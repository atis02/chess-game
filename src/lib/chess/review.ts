import { Chess } from "chess.js";
import { parseUci, START_FEN, type Color } from "./rules";

/**
 * Engine-based move review, shared by the browser (which runs Stockfish) and the
 * server (which re-derives every verdict from the raw numbers before trusting them).
 *
 * Evaluations are centipawns from White's point of view. A forced mate is stored
 * as ±(MATE - plies to mate), so "mate sooner" is always the larger number.
 */
export const MATE = 100_000;

/** One analysed position: evaluation and the engine's best move from it. */
export interface PositionEval {
  /** Centipawns, White's point of view (mate encoded around ±MATE). */
  e: number;
  /** Best move in UCI, or null when the position is already over. */
  b: string | null;
}

export type MoveClass = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export interface MoveVerdict {
  ply: number; // 1-based
  color: Color;
  san: string;
  uci: string;
  /** Engine's preferred move (SAN) from the position before, if different. */
  bestSan: string | null;
  bestUci: string | null;
  /** Evaluation before/after, in pawns from the mover's point of view (mates clamped to ±99). */
  before: number;
  after: number;
  /** Drop of the mover's winning chances, 0..1 (scale of lichess "win%" / 100). */
  loss: number;
  cls: MoveClass;
}

export interface SideSummary {
  accuracy: number;
  inaccuracies: number;
  mistakes: number;
  blunders: number;
}

export interface GameReview {
  moves: MoveVerdict[];
  white: SideSummary;
  black: SideSummary;
}

/** Winning chances in [-1, 1] for White, same curve lichess uses. */
export function winChances(cp: number): number {
  if (cp >= MATE - 1000) return 1;
  if (cp <= -(MATE - 1000)) return -1;
  const c = Math.max(-1000, Math.min(1000, cp));
  return 2 / (1 + Math.exp(-0.00368208 * c)) - 1;
}

function pawns(cp: number, color: Color): number {
  const v = color === "w" ? cp : -cp;
  if (v >= MATE - 1000) return 99;
  if (v <= -(MATE - 1000)) return -99;
  return Math.round(v) / 100;
}

function classify(loss: number, isBest: boolean): MoveClass {
  if (isBest) return "best";
  if (loss >= 0.3) return "blunder";
  if (loss >= 0.2) return "mistake";
  if (loss >= 0.1) return "inaccuracy";
  return "good";
}

/** Per-move accuracy (lichess formula) from the drop in win% (0..100). */
function moveAccuracy(winDropPercent: number): number {
  const a = 103.1668100711649 * Math.exp(-0.04354415386753951 * winDropPercent) - 3.166924740191411;
  return Math.max(0, Math.min(100, a));
}

/** Score of a position that is already over (checkmate, stalemate...), White's view. */
export function terminalEval(fen: string): number | null {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return chess.turn() === "w" ? -MATE : MATE;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  return null;
}

/** Convert a UCI engine score (side-to-move view) to White's view. */
export function scoreToWhite(kind: "cp" | "mate", value: number, sideToMove: Color): number {
  let v: number;
  if (kind === "mate") v = value === 0 ? -MATE : value > 0 ? MATE - value : -MATE - value;
  else v = value;
  return sideToMove === "w" ? v : -v;
}

/**
 * Build verdicts for every move.
 * @param ucis   the game's moves in UCI
 * @param evals  ucis.length + 1 evaluations (start position first)
 */
export function reviewGame(ucis: string[], evals: PositionEval[], startFen = START_FEN): GameReview {
  if (evals.length !== ucis.length + 1) throw new Error("evals must have one entry per position");
  const chess = new Chess(startFen);
  const moves: MoveVerdict[] = [];
  const acc: Record<Color, number[]> = { w: [], b: [] };

  for (let i = 0; i < ucis.length; i++) {
    const color = chess.turn() as Color;
    const before = evals[i];
    const after = evals[i + 1];
    let bestSan: string | null = null;
    if (before.b && before.b !== ucis[i]) {
      try {
        bestSan = new Chess(chess.fen()).move(parseUci(before.b)).san;
      } catch {
        bestSan = null; // engine suggestion not legal here (tampered or stale): ignore it
      }
    }
    const played = chess.move(parseUci(ucis[i]));
    const sign = color === "w" ? 1 : -1;
    const wcBefore = sign * winChances(before.e);
    const wcAfter = sign * winChances(after.e);
    const loss = Math.max(0, (wcBefore - wcAfter) / 2); // to 0..1
    const isBest = before.b === ucis[i];
    acc[color].push(moveAccuracy(loss * 100));
    moves.push({
      ply: i + 1,
      color,
      san: played.san,
      uci: ucis[i],
      bestSan: isBest ? null : bestSan,
      bestUci: isBest || !bestSan ? null : before.b,
      before: pawns(before.e, color),
      after: pawns(after.e, color),
      loss: Math.round(loss * 1000) / 1000,
      cls: classify(loss * 2, isBest), // thresholds are on the [-1, 1] scale
    });
  }

  const side = (c: Color): SideSummary => {
    const mine = moves.filter((m) => m.color === c);
    const list = acc[c];
    return {
      accuracy: list.length ? Math.round((list.reduce((s, x) => s + x, 0) / list.length) * 10) / 10 : 0,
      inaccuracies: mine.filter((m) => m.cls === "inaccuracy").length,
      mistakes: mine.filter((m) => m.cls === "mistake").length,
      blunders: mine.filter((m) => m.cls === "blunder").length,
    };
  };
  return { moves, white: side("w"), black: side("b") };
}

export const CLASS_MARK: Record<MoveClass, string> = {
  best: "",
  good: "",
  inaccuracy: "?!",
  mistake: "?",
  blunder: "??",
};

export const CLASS_LABEL: Record<MoveClass, string> = {
  best: "Лучший ход",
  good: "Хороший ход",
  inaccuracy: "Неточность",
  mistake: "Ошибка",
  blunder: "Зевок",
};
