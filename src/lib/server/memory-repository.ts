import { randomUUID } from "node:crypto";
import type { Color } from "@/lib/chess/rules";
import type { GamePatch, GameRepository, GameRow, MoveRow, NewGame, NewMove, ProfileRow, ReviewRow } from "./repository";

/**
 * In-memory repository with the same semantics as the PostgreSQL one
 * (atomic version-checked commits, unique constraints). Used by tests and the
 * optional local "memory" backend. Never used in production.
 */
export class MemoryRepository implements GameRepository {
  games = new Map<string, GameRow>();
  moves = new Map<string, MoveRow[]>();
  profiles = new Map<string, ProfileRow>();
  rate = new Map<string, { start: number; count: number }>();
  reviews = new Map<string, ReviewRow>();
  private moveSeq = 1;
  /** Optional artificial delay to widen race windows in concurrency tests. */
  delayMs = 0;

  private async tick() {
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    else await Promise.resolve();
  }

  async insertGame(game: NewGame): Promise<GameRow> {
    await this.tick();
    const now = new Date().toISOString();
    const row: GameRow = { ...game, id: game.id ?? randomUUID(), version: 1, created_at: now, updated_at: now };
    this.games.set(row.id, row);
    this.moves.set(row.id, []);
    return { ...row };
  }

  async getGame(id: string) {
    await this.tick();
    const g = this.games.get(id);
    return g ? { ...g } : null;
  }

  async deleteGame(id: string) {
    this.games.delete(id);
    this.moves.delete(id);
  }

  async listMoves(gameId: string) {
    await this.tick();
    return (this.moves.get(gameId) ?? []).map((m) => ({ ...m }));
  }

  async commit(gameId: string, expectedVersion: number, patch: GamePatch, move?: NewMove) {
    await this.tick();
    // Everything below runs synchronously, i.e. atomically w.r.t. other calls.
    const cur = this.games.get(gameId);
    if (!cur || cur.version !== expectedVersion) return null;
    const list = this.moves.get(gameId) ?? [];
    if (move) {
      if (list.some((m) => m.ply === move.ply)) return null;
      if (move.client_move_id && list.some((m) => m.client_move_id === move.client_move_id)) return null;
    }
    const next: GameRow = { ...cur, ...patch, version: cur.version + 1, updated_at: new Date().toISOString() };
    this.games.set(gameId, next);
    if (move) {
      list.push({ ...move, id: this.moveSeq++, game_id: gameId, created_at: new Date().toISOString() });
      this.moves.set(gameId, list);
    }
    return { ...next };
  }

  async findProfileByHash(secretHash: string) {
    await this.tick();
    for (const p of this.profiles.values()) if (p.secret_hash === secretHash) return { ...p };
    return null;
  }

  async getProfile(id: string) {
    const p = this.profiles.get(id);
    return p ? { ...p } : null;
  }

  async insertProfile(secretHash: string, displayName: string | null) {
    const now = new Date().toISOString();
    const p: ProfileRow = { id: randomUUID(), secret_hash: secretHash, display_name: displayName, user_id: null, created_at: now, last_seen_at: now };
    this.profiles.set(p.id, p);
    return { ...p };
  }

  async touchProfile(id: string, displayName?: string | null) {
    const p = this.profiles.get(id);
    if (!p) return;
    p.last_seen_at = new Date().toISOString();
    if (displayName) p.display_name = displayName;
  }

  async listGamesForProfile(profileId: string, limit: number) {
    return [...this.games.values()]
      .filter((g) => g.white_profile_id === profileId || g.black_profile_id === profileId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((g) => ({ ...g }));
  }

  async listGamesForProfiles(profileIds: string[], limit: number) {
    const ids = new Set(profileIds);
    return [...this.games.values()]
      .filter((g) => (g.white_profile_id && ids.has(g.white_profile_id)) || (g.black_profile_id && ids.has(g.black_profile_id)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((g) => ({ ...g }));
  }

  async getProfiles(ids: string[]) {
    return ids.map((id) => this.profiles.get(id)).filter((p): p is ProfileRow => !!p).map((p) => ({ ...p }));
  }

  async listProfilesForUser(userId: string) {
    return [...this.profiles.values()].filter((p) => p.user_id === userId).map((p) => ({ ...p }));
  }

  async linkProfile(profileId: string, userId: string) {
    const p = this.profiles.get(profileId);
    if (p) p.user_id = userId;
  }

  async getReview(gameId: string, color: Color) {
    const r = this.reviews.get(`${gameId}:${color}`);
    return r ? { ...r } : null;
  }

  async saveReview(row: Omit<ReviewRow, "created_at">) {
    const key = `${row.game_id}:${row.color}`;
    const existing = this.reviews.get(key);
    if (existing) return { ...existing };
    const stored = { ...row, created_at: new Date().toISOString() };
    this.reviews.set(key, stored);
    return { ...stored };
  }

  async listReviewsForProfiles(profileIds: string[], limit: number) {
    const ids = new Set(profileIds);
    return [...this.reviews.values()]
      .filter((r) => r.profile_id && ids.has(r.profile_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((r) => ({ ...r }));
  }

  async hitRateLimit(key: string, limit: number, windowSeconds: number) {
    const now = Date.now();
    const cur = this.rate.get(key);
    if (!cur || now - cur.start > windowSeconds * 1000) {
      this.rate.set(key, { start: now, count: 1 });
      return 1 <= limit;
    }
    cur.count++;
    return cur.count <= limit;
  }
}
