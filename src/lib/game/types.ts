import type { Color, DrawClaim, GameResult, Termination } from "@/lib/chess/rules";
import type { TimeControlId } from "@/lib/chess/time-control";

export type GameStatus = "waiting" | "active" | "finished" | "aborted";

/** Everything both players are allowed to see. Contains no secrets. */
export interface PublicGameState {
  id: string;
  status: GameStatus;
  result: GameResult | null;
  termination: Termination | null;
  fen: string;
  pgn: string;
  turn: Color;
  ply: number;
  moveNumber: number;
  version: number;
  white: { name: string | null; joined: boolean };
  black: { name: string | null; joined: boolean };
  timeControl: { id: TimeControlId; initialMs: number | null; incrementMs: number };
  clock: { whiteMs: number; blackMs: number; turnStartedAt: number | null } | null;
  drawOfferBy: Color | null;
  claimableDraw: DrawClaim | null;
  moves: { san: string; uci: string }[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  rematchGameId: string | null;
  previousGameId: string | null;
  /** Server clock (epoch ms) when this snapshot was produced, for clock sync. */
  serverNow: number;
}

/** A player's authenticated view of a game. */
export interface PlayerGameView {
  state: PublicGameState;
  you: Color;
  /** Secret Realtime channel name; only handed to authenticated players. */
  channel: string;
}

export interface InvitePreview {
  gameId: string;
  hostName: string | null;
  hostColor: Color;
  timeControl: PublicGameState["timeControl"];
  status: GameStatus;
  seatAvailable: boolean;
}

export interface HistoryGame {
  id: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  status: GameStatus;
  result: GameResult | null;
  termination: Termination | null;
  you: Color;
  opponentName: string | null;
  plies: number;
  fen: string;
  pgn: string;
  timeControlId: TimeControlId;
}

export interface HistoryStats {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
}

/** Your record against one opponent (grouped by their account or browser). */
export interface OpponentStats {
  key: string;
  name: string;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  lastPlayedAt: string;
}

/** The AI coach's report for one side of one game. */
export interface CoachReport {
  summary: string;
  opening: string;
  mistakes: { ply: number; title: string; explanation: string; better: string }[];
  strengths: string[];
  lessons: string[];
  repeated: string[];
}

export interface StoredCoachReport {
  gameId: string;
  color: "w" | "b";
  report: CoachReport;
  model: string;
  createdAt: string;
}

export interface HistoryResponse {
  games: HistoryGame[];
  stats: HistoryStats;
  opponents: OpponentStats[];
  /** Lessons from the most recent AI reviews, newest first. */
  lessons: { gameId: string; createdAt: string; opponentName: string | null; lessons: string[] }[];
  /** True when this browser is linked to an email account. */
  account: boolean;
}

export type GameAction =
  | "resign"
  | "offer_draw"
  | "accept_draw"
  | "decline_draw"
  | "claim_draw"
  | "claim_timeout"
  | "abort";

export interface ApiErrorBody {
  error: { code: string; message: string };
  state?: PublicGameState;
}
