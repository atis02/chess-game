import type { Color, GameResult, Termination } from "@/lib/chess/rules";
import type { TimeControlId } from "@/lib/chess/time-control";
import type { GameStatus } from "@/lib/game/types";

/** A row of the `games` table. */
export interface GameRow {
  id: string;
  invite_token_hash: string;
  white_player_token_hash: string | null;
  black_player_token_hash: string | null;
  white_profile_id: string | null;
  black_profile_id: string | null;
  white_player_name: string | null;
  black_player_name: string | null;
  host_color: Color;
  time_control: TimeControlId;
  initial_ms: number | null;
  increment_ms: number;
  white_time_ms: number | null;
  black_time_ms: number | null;
  turn_started_at: string | null;
  current_fen: string;
  pgn: string;
  status: GameStatus;
  result: GameResult | null;
  termination: Termination | null;
  current_turn: Color;
  ply_count: number;
  move_number: number;
  version: number;
  draw_offer_by: Color | null;
  realtime_channel: string;
  previous_game_id: string | null;
  rematch_game_id: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

/** Columns a transition may change. `version` and `updated_at` are managed by the commit. */
export type GamePatch = Partial<
  Omit<GameRow, "id" | "version" | "created_at" | "updated_at" | "realtime_channel" | "invite_token_hash">
>;

export type NewGame = Omit<GameRow, "id" | "version" | "created_at" | "updated_at"> & { id?: string };

export interface MoveRow {
  id: number;
  game_id: string;
  ply: number;
  move_number: number;
  color: Color;
  san: string;
  uci: string;
  fen_after_move: string;
  client_move_id: string | null;
  white_time_ms: number | null;
  black_time_ms: number | null;
  created_at: string;
}

export type NewMove = Omit<MoveRow, "id" | "game_id" | "created_at">;

export interface ProfileRow {
  id: string;
  secret_hash: string;
  display_name: string | null;
  /** Supabase Auth user this browser profile is linked to (email account). */
  user_id: string | null;
  created_at: string;
  last_seen_at: string;
}

export interface ReviewRow {
  game_id: string;
  color: Color;
  profile_id: string | null;
  report: unknown;
  model: string;
  created_at: string;
}

/**
 * Persistence boundary. The production implementation talks to Supabase
 * PostgreSQL; tests use an in-memory implementation with identical semantics.
 */
export interface GameRepository {
  insertGame(game: NewGame): Promise<GameRow>;
  getGame(id: string): Promise<GameRow | null>;
  deleteGame(id: string): Promise<void>;
  listMoves(gameId: string): Promise<MoveRow[]>;
  /**
   * Atomically apply `patch` (and optionally insert `move`) if and only if the
   * game's version still equals `expectedVersion`. Increments the version.
   * Returns the updated row, or null on a version conflict.
   */
  commit(gameId: string, expectedVersion: number, patch: GamePatch, move?: NewMove): Promise<GameRow | null>;
  findProfileByHash(secretHash: string): Promise<ProfileRow | null>;
  getProfile(id: string): Promise<ProfileRow | null>;
  insertProfile(secretHash: string, displayName: string | null): Promise<ProfileRow>;
  touchProfile(id: string, displayName?: string | null): Promise<void>;
  listGamesForProfile(profileId: string, limit: number): Promise<GameRow[]>;
  listGamesForProfiles(profileIds: string[], limit: number): Promise<GameRow[]>;
  getProfiles(ids: string[]): Promise<ProfileRow[]>;
  listProfilesForUser(userId: string): Promise<ProfileRow[]>;
  linkProfile(profileId: string, userId: string): Promise<void>;
  getReview(gameId: string, color: Color): Promise<ReviewRow | null>;
  /** Insert unless one exists already; returns the stored row either way. */
  saveReview(row: Omit<ReviewRow, "created_at">): Promise<ReviewRow>;
  listReviewsForProfiles(profileIds: string[], limit: number): Promise<ReviewRow[]>;
  /** Count a hit for `key`; returns false once more than `limit` hits occur within the window. */
  hitRateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean>;
}

/** Pushes fresh public state to subscribers. Failures must never break a request. */
export interface Broadcaster {
  publish(channel: string, event: string, payload: unknown): Promise<void>;
}
