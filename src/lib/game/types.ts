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
