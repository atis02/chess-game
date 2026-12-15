import { Chess, type Move, type Square } from "chess.js";

export type Color = "w" | "b";
export type GameResult = "1-0" | "0-1" | "1/2-1/2";
export type Termination =
  | "checkmate"
  | "resignation"
  | "timeout"
  | "timeout_vs_insufficient_material"
  | "stalemate"
  | "insufficient_material"
  | "threefold_repetition"
  | "fivefold_repetition"
  | "fifty_move_rule"
  | "seventy_five_move_rule"
  | "agreement"
  | "aborted";

export type DrawClaim = "threefold_repetition" | "fifty_move_rule";

export interface GameEnd {
  result: GameResult | null;
  termination: Termination;
}

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export const PROMOTION_PIECES = ["q", "r", "b", "n"] as const;
export type PromotionPiece = (typeof PROMOTION_PIECES)[number];

export function opposite(color: Color): Color {
  return color === "w" ? "b" : "w";
}

export function winFor(color: Color): GameResult {
  return color === "w" ? "1-0" : "0-1";
}

/** UCI notation for a chess.js move, e.g. e2e4 or e7e8q. */
export function toUci(move: Pick<Move, "from" | "to" | "promotion">): string {
  return `${move.from}${move.to}${move.promotion ?? ""}`;
}

export function parseUci(uci: string): { from: Square; to: Square; promotion?: PromotionPiece } {
  const from = uci.slice(0, 2) as Square;
  const to = uci.slice(2, 4) as Square;
  const promo = uci.slice(4, 5);
  return promo ? { from, to, promotion: promo as PromotionPiece } : { from, to };
}

/**
 * Key identifying a position for repetition purposes (FIDE 9.2): same pieces on the
 * same squares, same side to move, same castling rights and same en-passant
 * possibilities. The en-passant square only counts if a capture is actually legal.
 */
export function positionKey(chess: Chess): string {
  const [board, turn, castling, ep] = chess.fen().split(" ");
  let epKey = "-";
  if (ep && ep !== "-") {
    const canCapture = chess.moves({ verbose: true }).some((m) => m.isEnPassant());
    if (canCapture) epKey = ep;
  }
  return `${board} ${turn} ${castling} ${epKey}`;
}

export interface ReplayResult {
  chess: Chess;
  /** How many times the current position has occurred (including now). */
  repetitions: number;
  /** Occurrence count of every position reached so far, keyed by positionKey. */
  counts: Map<string, number>;
  moves: Move[];
}

/** Play one more move on a replayed game, keeping repetition counts up to date. */
export function advance(game: ReplayResult, input: MoveInput): Move | null {
  const move = tryMove(game.chess, input);
  if (!move) return null;
  const k = positionKey(game.chess);
  const n = (game.counts.get(k) ?? 0) + 1;
  game.counts.set(k, n);
  game.repetitions = n;
  game.moves.push(move);
  return move;
}

/** Rebuild a game from its UCI move list. Throws if any move is illegal. */
export function replay(uciMoves: readonly string[]): ReplayResult {
  const chess = new Chess();
  const counts = new Map<string, number>();
  const bump = () => {
    const k = positionKey(chess);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  bump();
  const moves: Move[] = [];
  for (const uci of uciMoves) {
    moves.push(chess.move(parseUci(uci)));
    bump();
  }
  return { chess, repetitions: counts.get(positionKey(chess)) ?? 1, counts, moves };
}

export function halfmoveClock(chess: Chess): number {
  return Number(chess.fen().split(" ")[4] ?? 0);
}

/**
 * Game-ending conditions that apply automatically, without any claim
 * (FIDE Laws 5.1, 5.2, 9.6).
 */
export function automaticEnd(chess: Chess, repetitions: number): GameEnd | null {
  if (chess.isCheckmate()) {
    // Side to move is mated: the other side wins.
    return { result: winFor(opposite(chess.turn())), termination: "checkmate" };
  }
  if (chess.isStalemate()) return { result: "1/2-1/2", termination: "stalemate" };
  if (chess.isInsufficientMaterial()) {
    return { result: "1/2-1/2", termination: "insufficient_material" };
  }
  if (repetitions >= 5) return { result: "1/2-1/2", termination: "fivefold_repetition" };
  if (halfmoveClock(chess) >= 150) {
    return { result: "1/2-1/2", termination: "seventy_five_move_rule" };
  }
  return null;
}

/** Draws a player may claim in the current position (FIDE 9.2 and 9.3). */
export function claimableDraw(chess: Chess, repetitions: number): DrawClaim | null {
  if (repetitions >= 3) return "threefold_repetition";
  if (halfmoveClock(chess) >= 100) return "fifty_move_rule";
  return null;
}

/**
 * Whether `color` could possibly checkmate with its remaining material
 * (used to decide a timeout: FIDE 6.9 — if the opponent cannot mate, it is a draw).
 */
export function hasMatingMaterial(chess: Chess, color: Color): boolean {
  let minors = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.color !== color) continue;
      if (sq.type === "p" || sq.type === "r" || sq.type === "q") return true;
      if (sq.type === "b" || sq.type === "n") minors++;
    }
  }
  return minors >= 2;
}

export function timeoutEnd(chess: Chess, flagged: Color): GameEnd {
  const winner = opposite(flagged);
  if (!hasMatingMaterial(chess, winner)) {
    return { result: "1/2-1/2", termination: "timeout_vs_insufficient_material" };
  }
  return { result: winFor(winner), termination: "timeout" };
}

export interface MoveInput {
  from: string;
  to: string;
  promotion?: string;
}

/** Attempt a move; returns the move or null if illegal. Never throws. */
export function tryMove(chess: Chess, input: MoveInput): Move | null {
  try {
    return chess.move({ from: input.from, to: input.to, promotion: input.promotion });
  } catch {
    return null;
  }
}

export function isPromotionMove(chess: Chess, from: string, to: string): boolean {
  return chess
    .moves({ verbose: true, square: from as Square })
    .some((m) => m.to === to && m.isPromotion());
}

// ---------------------------------------------------------------- clocks

export interface ClockState {
  whiteMs: number;
  blackMs: number;
  /** Epoch ms when the side to move started thinking; null before the first move. */
  turnStartedAt: number | null;
}

/** Remaining time for `color` at time `now` (the side to move loses time while thinking). */
export function remainingMs(clock: ClockState, color: Color, turn: Color, now: number): number {
  const base = color === "w" ? clock.whiteMs : clock.blackMs;
  if (clock.turnStartedAt === null || color !== turn) return base;
  return base - Math.max(0, now - clock.turnStartedAt);
}

export interface ClockAfterMove {
  clock: ClockState;
  flagged: boolean;
}

/**
 * Apply a move by `mover` at `now`. Like lichess, the first move of each side is
 * free: nothing runs after White's first move, the clock starts once Black has
 * answered (White's time then runs), and from there time is deducted on every
 * move and the increment is added to the mover.
 */
export function clockAfterMove(
  clock: ClockState,
  mover: Color,
  now: number,
  incrementMs: number,
): ClockAfterMove {
  if (clock.turnStartedAt === null) {
    return { clock: { ...clock, turnStartedAt: mover === "w" ? null : now }, flagged: false };
  }
  const left = remainingMs(clock, mover, mover, now);
  if (left <= 0) {
    const zeroed = mover === "w" ? { ...clock, whiteMs: 0 } : { ...clock, blackMs: 0 };
    return { clock: zeroed, flagged: true };
  }
  const updated = left + incrementMs;
  return {
    clock: {
      whiteMs: mover === "w" ? updated : clock.whiteMs,
      blackMs: mover === "b" ? updated : clock.blackMs,
      turnStartedAt: now,
    },
    flagged: false,
  };
}

// ---------------------------------------------------------------- PGN

/** Human-readable (Russian) description of how a game ended. */
export function terminationText(end: { termination: Termination | null; result: GameResult | null }): string {
  const winner = end.result === "1-0" ? "белых" : end.result === "0-1" ? "чёрных" : null;
  const loser = end.result === "1-0" ? "Чёрные" : "Белые";
  const loserGen = end.result === "1-0" ? "чёрных" : "белых";
  switch (end.termination) {
    case "checkmate":
      return `Мат — победа ${winner}`;
    case "resignation":
      return `${loser} сдались — победа ${winner}`;
    case "timeout":
      return `У ${loserGen} закончилось время — победа ${winner}`;
    case "timeout_vs_insufficient_material":
      return "Время вышло, но у соперника не хватает материала для мата — ничья";
    case "stalemate":
      return "Пат — ничья";
    case "insufficient_material":
      return "Недостаточно материала для мата — ничья";
    case "threefold_repetition":
      return "Троекратное повторение позиции — ничья";
    case "fivefold_repetition":
      return "Пятикратное повторение позиции — ничья";
    case "fifty_move_rule":
      return "Правило 50 ходов — ничья";
    case "seventy_five_move_rule":
      return "Правило 75 ходов — ничья";
    case "agreement":
      return "Ничья по соглашению";
    case "aborted":
      return "Партия прервана";
    default:
      return "";
  }
}

/** Standard PGN Termination tag values. */
function pgnTermination(t: Termination): string {
  if (t === "timeout" || t === "timeout_vs_insufficient_material") return "Time forfeit";
  if (t === "aborted") return "Abandoned";
  return "Normal";
}

export interface PgnInfo {
  white: string;
  black: string;
  date: Date;
  result: GameResult | null;
  termination: Termination | null;
  timeControl: string;
  site?: string;
}

/** Many PGN readers mishandle escaped quotes, so normalise them instead. */
function pgnEscape(value: string): string {
  return value.replace(/\\/g, "/").replace(/"/g, "'").replace(/[\r\n\]]/g, " ");
}

export function buildPgn(info: PgnInfo, sanMoves: readonly string[]): string {
  const d = info.date;
  const date = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
  const result = info.result ?? "*";
  const tc =
    info.timeControl === "unlimited"
      ? "-"
      : (() => {
          const [m, inc] = info.timeControl.split("+").map(Number);
          return `${m * 60}+${inc}`;
        })();
  const headers: [string, string][] = [
    ["Event", "Private game"],
    ["Site", info.site ?? "Private Chess"],
    ["Date", date],
    ["Round", "-"],
    ["White", info.white],
    ["Black", info.black],
    ["Result", result],
    ["TimeControl", tc],
  ];
  if (info.termination) headers.push(["Termination", pgnTermination(info.termination)]);
  const head = headers.map(([k, v]) => `[${k} "${pgnEscape(v)}"]`).join("\n");

  const tokens: string[] = [];
  sanMoves.forEach((san, i) => {
    if (i % 2 === 0) tokens.push(`${i / 2 + 1}.`);
    tokens.push(san);
  });
  tokens.push(result);
  // Wrap movetext at 80 columns.
  const lines: string[] = [];
  let line = "";
  for (const t of tokens) {
    if (line.length + t.length + 1 > 80) {
      lines.push(line);
      line = t;
    } else {
      line = line ? `${line} ${t}` : t;
    }
  }
  if (line) lines.push(line);
  return `${head}\n\n${lines.join("\n")}\n`;
}
