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
} from "./repository";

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
    return (data as ProfileRow | null) ?? null;
  }

  async getProfile(id: string): Promise<ProfileRow | null> {
    const { data, error } = await this.db.from("profiles").select("*").eq("id", id).maybeSingle();
    if (error) throw new DatabaseError("getProfile", error);
    return (data as ProfileRow | null) ?? null;
  }

  async insertProfile(secretHash: string, displayName: string | null): Promise<ProfileRow> {
    const { data, error } = await this.db
      .from("profiles")
      .insert({ secret_hash: secretHash, display_name: displayName })
      .select("*")
      .single();
    if (error) throw new DatabaseError("insertProfile", error);
    return data as ProfileRow;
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
