import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

/**
 * Runs the real Supabase migration against an embedded PostgreSQL (PGlite) and
 * checks the atomic commit function, constraints and privileges.
 */
const sql = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261213000000_init_chess.sql"), "utf8");
const sql2 = readFileSync(path.resolve(__dirname, "../../supabase/migrations/20261214000000_accounts_reviews.sql"), "utf8");
const h = (c: string) => c.repeat(64);

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  // Roles that exist in every Supabase project.
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key default gen_random_uuid());
  `);
  await db.exec(sql);
  await db.exec(sql2);
  // The second migration is idempotent.
  await db.exec(sql2);
}, 60_000);

async function newGame() {
  const res = await db.query<{ id: string; version: number }>(
    `insert into public.games (invite_token_hash, white_player_token_hash, white_player_name, realtime_channel)
     values ($1, $2, 'Host', 'game-' || gen_random_uuid()) returning id, version`,
    [h("a"), h("b")],
  );
  return res.rows[0];
}

async function commit(id: string, version: number, patch: object, move: object | null = null) {
  const res = await db.query<{ version: number; status: string; ply_count: number; white_player_name: string; realtime_channel: string }>(
    `select * from public.commit_game($1, $2, $3::jsonb, $4::jsonb)`,
    [id, version, JSON.stringify(patch), move ? JSON.stringify(move) : null],
  );
  return res.rows[0] ?? null;
}

describe("supabase migration", () => {
  it("commit_game applies a patch atomically and bumps the version", async () => {
    const g = await newGame();
    const row = await commit(g.id, g.version, {
      black_player_token_hash: h("c"),
      black_player_name: "Guest",
      status: "active",
      started_at: new Date().toISOString(),
    });
    expect(row).toMatchObject({ version: g.version + 1, status: "active", white_player_name: "Host" });
  });

  it("returns no row on a version conflict and changes nothing", async () => {
    const g = await newGame();
    expect(await commit(g.id, g.version + 5, { white_player_name: "Hacker" })).toBeNull();
    const cur = await db.query<{ white_player_name: string; version: number }>(
      "select white_player_name, version from public.games where id = $1",
      [g.id],
    );
    expect(cur.rows[0]).toEqual({ white_player_name: "Host", version: g.version });
  });

  it("never lets a patch change immutable columns", async () => {
    const g = await newGame();
    const row = await commit(g.id, g.version, { realtime_channel: "stolen", version: 999, white_player_name: "X" });
    expect(row!.realtime_channel).not.toBe("stolen");
    expect(row!.version).toBe(g.version + 1);
  });

  it("inserts the move in the same transaction and enforces ply order", async () => {
    const g = await newGame();
    const active = await commit(g.id, g.version, { black_player_token_hash: h("c"), status: "active" });
    const move = {
      ply: 1, move_number: 1, color: "w", san: "e4", uci: "e2e4",
      fen_after_move: "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1",
      client_move_id: "00000000-0000-4000-8000-000000000001", white_time_ms: null, black_time_ms: null,
    };
    const after = await commit(g.id, active!.version, { ply_count: 1, current_turn: "b" }, move);
    expect(after!.ply_count).toBe(1);
    const moves = await db.query("select ply, uci from public.moves where game_id = $1", [g.id]);
    expect(moves.rows).toEqual([{ ply: 1, uci: "e2e4" }]);

    // A mismatched ply aborts the whole transaction (game row untouched).
    await expect(commit(g.id, after!.version, { ply_count: 5 }, { ...move, ply: 2, client_move_id: null })).rejects.toThrow();
    const cur = await db.query<{ ply_count: number }>("select ply_count from public.games where id = $1", [g.id]);
    expect(cur.rows[0].ply_count).toBe(1);

    // Duplicate client_move_id is rejected by the unique constraint.
    await expect(commit(g.id, after!.version, { ply_count: 2 }, { ...move, ply: 2 })).rejects.toThrow(/duplicate|unique/i);
  });

  it("enforces state constraints (active needs both seats, results need a termination)", async () => {
    const g = await newGame();
    await expect(commit(g.id, g.version, { status: "active" })).rejects.toThrow(/games_active_has_both_seats/);
    await expect(commit(g.id, g.version, { status: "finished", result: "1-0" })).rejects.toThrow(/games_finished_consistency/);
  });

  it("rate limiting counts hits within a window", async () => {
    const hit = async () =>
      (await db.query<{ ok: boolean }>("select public.hit_rate_limit('k', 2, 60) as ok")).rows[0].ok;
    expect(await hit()).toBe(true);
    expect(await hit()).toBe(true);
    expect(await hit()).toBe(false);
  });

  it("the anon role (public key) can neither read nor write any table or call functions", async () => {
    await newGame();
    await db.exec("set role anon");
    try {
      await expect(db.query("select * from public.games")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.moves")).rejects.toThrow(/permission denied/);
      await expect(db.query("select * from public.profiles")).rejects.toThrow(/permission denied/);
      await expect(db.query("delete from public.games")).rejects.toThrow(/permission denied/);
      await expect(
        db.query("select * from public.commit_game(gen_random_uuid(), 1, '{}'::jsonb, null)"),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await db.exec("reset role");
    }
  });

  it("RLS is enabled on every table", async () => {
    const res = await db.query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r' order by relname`,
    );
    expect(res.rows).toEqual([
      { relname: "game_reviews", relrowsecurity: true },
      { relname: "games", relrowsecurity: true },
      { relname: "moves", relrowsecurity: true },
      { relname: "profiles", relrowsecurity: true },
      { relname: "rate_limits", relrowsecurity: true },
    ]);
  });
});

describe("accounts and reviews migration", () => {
  it("links profiles to auth users and caches one review per game and side", async () => {
    const u = await db.query<{ id: string }>("insert into auth.users default values returning id");
    const p = await db.query<{ id: string }>(
      "insert into public.profiles (secret_hash, user_id) values ($1, $2) returning id",
      [h("e"), u.rows[0].id],
    );
    const g = await newGame();
    await db.query("insert into public.game_reviews (game_id, color, profile_id, report, model) values ($1, 'w', $2, '{}'::jsonb, 'm')", [
      g.id,
      p.rows[0].id,
    ]);
    await expect(
      db.query("insert into public.game_reviews (game_id, color, report, model) values ($1, 'w', '{}'::jsonb, 'm')", [g.id]),
    ).rejects.toThrow();
    await expect(
      db.query("insert into public.game_reviews (game_id, color, report, model) values ($1, 'x', '{}'::jsonb, 'm')", [g.id]),
    ).rejects.toThrow();
    // Deleting the user keeps the profile (and its games) but unlinks it.
    await db.query("delete from auth.users where id = $1", [u.rows[0].id]);
    const after = await db.query<{ user_id: string | null }>("select user_id from public.profiles where id = $1", [p.rows[0].id]);
    expect(after.rows[0].user_id).toBeNull();
    // Browsers (anon/authenticated) still cannot touch the new table.
    const priv = await db.query<{ ok: boolean }>("select has_table_privilege('anon', 'public.game_reviews', 'select') as ok");
    expect(priv.rows[0].ok).toBe(false);
  });
});
