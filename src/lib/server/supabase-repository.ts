import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Broadcaster,
  GamePatch,
  GameRepository,
  GameRow,
  MoveRow,
  NewGame,
  NewMove,
  ProfileRow,
  ReviewRow,
} from "./repository";
import type { Color } from "@/lib/chess/rules";

class DatabaseError extends Error {
  constructor(op: string, cause: { message?: string; code?: string } | null) {
    super(`Database error during ${op}${cause?.code ? ` (${cause.code})` : ""}: ${cause?.message ?? "unknown"}`);
    this.name = "DatabaseError";
  }
}

/** PostgreSQL (Supabase) implementation. Requires the service-role client: server only. */
export class SupabaseRepository implements GameRepository {
  constructor(private db: SupabaseClient) {}

  async insertGame(game: NewGame): Promise<GameRow> {
    const { data, error } = await this.db.from("games").insert(game).select("*").single();
    if (error) throw new DatabaseError("insertGame", error);
    return data as GameRow;
  }

  async getGame(id: string): Promise<GameRow | null> {
    if (!isUuid(id)) return null;
    const { data, error } = await this.db.from("games").select("*").eq("id", id).maybeSingle();
    if (error) throw new DatabaseError("getGame", error);
    return (data as GameRow | null) ?? null;
  }

  async deleteGame(id: string): Promise<void> {
    const { error } = await this.db.from("games").delete().eq("id", id);
    if (error) throw new DatabaseError("deleteGame", error);
  }

  async listMoves(gameId: string): Promise<MoveRow[]> {
    const { data, error } = await this.db
      .from("moves")
      .select("*")
      .eq("game_id", gameId)
      .order("ply", { ascending: true })
      .limit(2000);
    if (error) throw new DatabaseError("listMoves", error);
    return (data ?? []) as MoveRow[];
  }

  async commit(gameId: string, expectedVersion: number, patch: GamePatch, move?: NewMove): Promise<GameRow | null> {
    const { data, error } = await this.db.rpc("commit_game", {
      p_game_id: gameId,
      p_expected_version: expectedVersion,
      p_patch: patch,
      p_move: move ?? null,
    });
    if (error) {
      // unique_violation on (game_id, ply) / client_move_id: someone else won the race.
      if (error.code === "23505") return null;
      throw new DatabaseError("commit", error);
    }
    const rows = (data ?? []) as GameRow[];
    return rows[0] ?? null;
  }

  async findProfileByHash(secretHash: string): Promise<ProfileRow | null> {
    const { data, error } = await this.db.from("profiles").select("*").eq("secret_hash", secretHash).maybeSingle();
    if (error) throw new DatabaseError("findProfileByHash", error);
    return data ? withUser(data as ProfileRow) : null;
  }

  async getProfile(id: string): Promise<ProfileRow | null> {
    const { data, error } = await this.db.from("profiles").select("*").eq("id", id).maybeSingle();
    if (error) throw new DatabaseError("getProfile", error);
    return data ? withUser(data as ProfileRow) : null;
  }

  async insertProfile(secretHash: string, displayName: string | null): Promise<ProfileRow> {
    const { data, error } = await this.db
      .from("profiles")
      .insert({ secret_hash: secretHash, display_name: displayName })
      .select("*")
      .single();
    if (error) throw new DatabaseError("insertProfile", error);
    return withUser(data as ProfileRow);
  }

  async touchProfile(id: string, displayName?: string | null): Promise<void> {
    const update: Record<string, string> = { last_seen_at: new Date().toISOString() };
    if (displayName) update.display_name = displayName;
    const { error } = await this.db.from("profiles").update(update).eq("id", id);
    if (error) throw new DatabaseError("touchProfile", error);
  }

  async listGamesForProfile(profileId: string, limit: number): Promise<GameRow[]> {
    const { data, error } = await this.db
      .from("games")
      .select("*")
      .or(`white_profile_id.eq.${profileId},black_profile_id.eq.${profileId}`)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new DatabaseError("listGamesForProfile", error);
    return (data ?? []) as GameRow[];
  }

  async listGamesForProfiles(profileIds: string[], limit: number): Promise<GameRow[]> {
    const ids = profileIds.filter(isUuid);
    if (!ids.length) return [];
    const list = ids.join(",");
    const { data, error } = await this.db
      .from("games")
      .select("*")
      .or(`white_profile_id.in.(${list}),black_profile_id.in.(${list})`)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new DatabaseError("listGamesForProfiles", error);
    return (data ?? []) as GameRow[];
  }

  async getProfiles(ids: string[]): Promise<ProfileRow[]> {
    const valid = ids.filter(isUuid);
    if (!valid.length) return [];
    const { data, error } = await this.db.from("profiles").select("*").in("id", valid);
    if (error) throw new DatabaseError("getProfiles", error);
    return ((data ?? []) as ProfileRow[]).map(withUser);
  }

  async listProfilesForUser(userId: string): Promise<ProfileRow[]> {
    if (!isUuid(userId)) return [];
    const { data, error } = await this.db.from("profiles").select("*").eq("user_id", userId).limit(50);
    if (error) {
      if (missingTable(error)) return [];
      throw new DatabaseError("listProfilesForUser", error);
    }
    return ((data ?? []) as ProfileRow[]).map(withUser);
  }

  async linkProfile(profileId: string, userId: string): Promise<void> {
    const { error } = await this.db.from("profiles").update({ user_id: userId }).eq("id", profileId);
    if (error) throw new DatabaseError("linkProfile", error);
  }

  async getReview(gameId: string, color: Color): Promise<ReviewRow | null> {
    const { data, error } = await this.db
      .from("game_reviews")
      .select("*")
      .eq("game_id", gameId)
      .eq("color", color)
      .maybeSingle();
    if (error) {
      if (missingTable(error)) return null;
      throw new DatabaseError("getReview", error);
    }
    return (data as ReviewRow | null) ?? null;
  }

  async saveReview(row: Omit<ReviewRow, "created_at">): Promise<ReviewRow> {
    const { error } = await this.db
      .from("game_reviews")
      .upsert(row, { onConflict: "game_id,color", ignoreDuplicates: true });
    if (error) throw new DatabaseError("saveReview", error);
    const stored = await this.getReview(row.game_id, row.color);
    if (!stored) throw new DatabaseError("saveReview", { message: "row missing after insert" });
    return stored;
  }

  async listReviewsForProfiles(profileIds: string[], limit: number): Promise<ReviewRow[]> {
    const ids = profileIds.filter(isUuid);
    if (!ids.length) return [];
    const { data, error } = await this.db
      .from("game_reviews")
      .select("*")
      .in("profile_id", ids)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) {
      if (missingTable(error)) return [];
      throw new DatabaseError("listReviewsForProfiles", error);
    }
    return (data ?? []) as ReviewRow[];
  }

  async hitRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
    const { data, error } = await this.db.rpc("hit_rate_limit", {
      p_key: key,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });
    if (error) {
      // Fail open: rate limiting must not take the game down.
      console.error("[rate-limit]", error.message);
      return true;
    }
    return data === true;
  }
}

/**
 * Sends Realtime Broadcast messages through Supabase's REST endpoint using the
 * service-role key (server side only). Clients subscribe with the public anon key
 * to a secret channel name they only learn after authenticating as a player.
 */
export class SupabaseBroadcaster implements Broadcaster {
  constructor(
    private url: string,
    private serviceKey: string,
  ) {}

  async publish(channel: string, event: string, payload: unknown): Promise<void> {
    const res = await fetch(`${this.url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: this.serviceKey,
        Authorization: `Bearer ${this.serviceKey}`,
      },
      body: JSON.stringify({ messages: [{ topic: channel, event, payload, private: false }] }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`broadcast failed: ${res.status} ${await res.text().catch(() => "")}`);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(v: string): boolean {
  return UUID_RE.test(v);
}

/** Before the accounts migration the column is missing: treat as "not linked". */
function withUser(p: ProfileRow): ProfileRow {
  return { ...p, user_id: p.user_id ?? null };
}

let warnedMigration = false;
/** True when the accounts/reviews migration has not been applied yet. */
function missingTable(error: { code?: string; message?: string }): boolean {
  const missing = error.code === "42P01" || error.code === "42703" || error.code === "PGRST205" || error.code === "PGRST204";
  if (missing && !warnedMigration) {
    warnedMigration = true;
    console.warn("[db] accounts/reviews migration not applied: supabase/migrations/20261214000000_accounts_reviews.sql");
  }
  return missing;
}
