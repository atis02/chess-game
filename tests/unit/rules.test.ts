import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import {
  automaticEnd,
  buildPgn,
  claimableDraw,
  clockAfterMove,
  hasMatingMaterial,
  remainingMs,
  replay,
  timeoutEnd,
  tryMove,
  advance,
} from "@/lib/chess/rules";
import { formatClock, getTimeControl } from "@/lib/chess/time-control";

const play = (fen: string, from: string, to: string, promotion?: string) => {
  const c = new Chess(fen);
  return { chess: c, move: tryMove(c, { from, to, promotion }) };
};

describe("legal and illegal moves", () => {
  it("accepts standard opening moves including the pawn double step", () => {
    const g = replay(["e2e4", "e7e5", "g1f3", "b8c6"]);
    expect(g.chess.fen()).toBe("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3");
  });

  it("rejects illegal moves without throwing", () => {
    const c = new Chess();
    expect(tryMove(c, { from: "e2", to: "e5" })).toBeNull(); // pawn triple step
    expect(tryMove(c, { from: "e1", to: "e2" })).toBeNull(); // occupied by own piece
    expect(tryMove(c, { from: "e7", to: "e5" })).toBeNull(); // not White's piece
    expect(tryMove(c, { from: "zz", to: "e4" })).toBeNull(); // garbage
    expect(c.fen()).toBe(new Chess().fen());
  });

  it("rejects moves that leave the king in check (pinned piece)", () => {
    // White knight on e2 is pinned by the rook on e8.
    const { move } = play("4r1k1/8/8/8/8/8/4N3/4K3 w - - 0 1", "e2", "c3");
    expect(move).toBeNull();
  });

  it("replay throws on an illegal move list", () => {
    expect(() => replay(["e2e5"])).toThrow();
  });

  it("pawn captures diagonally only", () => {
    const g = replay(["e2e4", "d7d5"]);
    expect(tryMove(new Chess(g.chess.fen()), { from: "e4", to: "e5" })).not.toBeNull();
    const cap = tryMove(g.chess, { from: "e4", to: "d5" });
    expect(cap?.isCapture()).toBe(true);
  });
});

describe("check, checkmate, stalemate", () => {
  it("detects check", () => {
    const g = replay(["e2e4", "f7f6", "d1h5"]);
    expect(g.chess.inCheck()).toBe(true);
    expect(automaticEnd(g.chess, g.repetitions)).toBeNull();
  });

  it("detects checkmate (fool's mate) and awards the win", () => {
    const g = replay(["f2f3", "e7e5", "g2g4", "d8h4"]);
    expect(automaticEnd(g.chess, g.repetitions)).toEqual({ result: "0-1", termination: "checkmate" });
  });

  it("detects stalemate", () => {
    const c = new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(automaticEnd(c, 1)).toEqual({ result: "1/2-1/2", termination: "stalemate" });
  });
});

describe("castling", () => {
  const open = "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1";

  it("allows kingside and queenside castling", () => {
    const k = play(open, "e1", "g1");
    expect(k.move?.isKingsideCastle()).toBe(true);
    expect(k.chess.get("f1")?.type).toBe("r");
    const q = play(open, "e1", "c1");
    expect(q.move?.isQueensideCastle()).toBe(true);
    expect(q.chess.get("d1")?.type).toBe("r");
  });

  it("forbids castling through occupied squares", () => {
    expect(play("r3k2r/8/8/8/8/8/8/RN2K1NR w KQkq - 0 1", "e1", "g1").move).toBeNull();
    expect(play("r3k2r/8/8/8/8/8/8/RN2K1NR w KQkq - 0 1", "e1", "c1").move).toBeNull();
  });

  it("forbids castling out of, through or into check", () => {
    expect(play("4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1", "e1", "g1").move).toBeNull(); // in check
    expect(play("5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1", "e1", "g1").move).toBeNull(); // f1 attacked
    expect(play("6rk/8/8/8/8/8/8/R3K2R w KQ - 0 1", "e1", "g1").move).toBeNull(); // g1 attacked
    expect(play("3r2k1/8/8/8/8/8/8/R3K2R w KQ - 0 1", "e1", "c1").move).toBeNull(); // d1 attacked
  });

  it("loses castling rights after the king or rook moves", () => {
    const king = replay(["e2e4", "e7e5", "e1e2", "e8e7", "e2e1", "e7e8"]);
    expect(king.chess.getCastlingRights("w")).toEqual({ k: false, q: false });
    const rook = replay(["h2h4", "h7h5", "h1h2", "h8h7", "h2h1", "h7h8"]);
    expect(rook.chess.getCastlingRights("w")).toEqual({ k: false, q: true });
  });
});

describe("en passant", () => {
  it("allows en passant immediately after a double step", () => {
    const g = replay(["e2e4", "a7a6", "e4e5", "d7d5"]);
    const m = tryMove(g.chess, { from: "e5", to: "d6" });
    expect(m?.isEnPassant()).toBe(true);
    expect(g.chess.get("d5")).toBeUndefined();
  });

  it("forbids en passant one move later", () => {
    const g = replay(["e2e4", "a7a6", "e4e5", "d7d5", "a2a3", "a6a5"]);
    expect(tryMove(g.chess, { from: "e5", to: "d6" })).toBeNull();
  });
});

describe("promotion", () => {
  it.each(["q", "r", "b", "n"])("promotes to %s", (p) => {
    const { chess, move } = play("8/P6k/8/8/8/8/8/K7 w - - 0 1", "a7", "a8", p);
    expect(move?.isPromotion()).toBe(true);
    expect(chess.get("a8")?.type).toBe(p);
  });
});

describe("draw rules", () => {
  it("draws automatically on insufficient material", () => {
    expect(automaticEnd(new Chess("8/8/8/4k3/8/8/8/4K3 w - - 0 1"), 1)?.termination).toBe("insufficient_material");
    expect(automaticEnd(new Chess("8/8/8/4k3/8/8/8/3BK3 w - - 0 1"), 1)?.termination).toBe("insufficient_material");
    expect(automaticEnd(new Chess("8/8/8/4k3/8/8/8/3NK3 w - - 0 1"), 1)?.termination).toBe("insufficient_material");
    expect(automaticEnd(new Chess("8/8/8/4k3/8/8/8/3RK3 w - - 0 1"), 1)).toBeNull();
  });

  const shuffle = ["g1f3", "g8f6", "f3g1", "f6g8"];

  it("threefold repetition is claimable but not automatic", () => {
    const g = replay([...shuffle, ...shuffle]); // start position now occurred 3 times
    expect(g.repetitions).toBe(3);
    expect(claimableDraw(g.chess, g.repetitions)).toBe("threefold_repetition");
    expect(automaticEnd(g.chess, g.repetitions)).toBeNull();
  });

  it("fivefold repetition ends the game automatically", () => {
    const g = replay([...shuffle, ...shuffle, ...shuffle, ...shuffle]);
    expect(g.repetitions).toBe(5);
    expect(automaticEnd(g.chess, g.repetitions)).toEqual({ result: "1/2-1/2", termination: "fivefold_repetition" });
  });

  it("advance keeps repetition counts in sync with replay", () => {
    const g = replay([...shuffle, "g1f3", "g8f6", "f3g1"]);
    advance(g, { from: "f6", to: "g8" });
    expect(g.repetitions).toBe(3);
  });

  it("en passant rights distinguish otherwise identical positions", () => {
    // After d7d5 with an e5 pawn, en passant is possible: not the same position as later.
    const g = replay(["e2e4", "g8f6", "e4e5", "d7d5", "g1f3", "f6g8", "f3g1", "g8f6", "g1f3", "f6g8", "f3g1"]);
    expect(g.repetitions).toBeLessThan(3);
  });

  it("fifty-move rule is claimable at 100 half-moves, automatic at 150", () => {
    const at100 = new Chess("8/8/8/4k3/8/8/8/R3K3 w - - 100 80");
    expect(claimableDraw(at100, 1)).toBe("fifty_move_rule");
    expect(automaticEnd(at100, 1)).toBeNull();
    const at150 = new Chess("8/8/8/4k3/8/8/8/R3K3 w - - 150 110");
    expect(automaticEnd(at150, 1)).toEqual({ result: "1/2-1/2", termination: "seventy_five_move_rule" });
  });

  it("checkmate takes precedence over the 75-move rule", () => {
    const mated = new Chess("R5k1/5ppp/8/8/8/8/8/6K1 b - - 150 120");
    expect(automaticEnd(mated, 1)?.termination).toBe("checkmate");
  });
});

describe("clocks", () => {
  const tc = getTimeControl("3+2");
  const start = { whiteMs: tc.initialMs!, blackMs: tc.initialMs!, turnStartedAt: null };

  it("both first moves are free: the clock starts after Black's first move", () => {
    const w = clockAfterMove(start, "w", 1_000_000, tc.incrementMs);
    expect(w.clock).toEqual({ whiteMs: 180_000, blackMs: 180_000, turnStartedAt: null });
    const b = clockAfterMove(w.clock, "b", 1_060_000, tc.incrementMs);
    expect(b.clock).toEqual({ whiteMs: 180_000, blackMs: 180_000, turnStartedAt: 1_060_000 });
  });

  it("deducts thinking time and adds the increment", () => {
    const running = { ...start, turnStartedAt: 1_000_000 };
    const r = clockAfterMove(running, "b", 1_010_000, tc.incrementMs);
    expect(r.flagged).toBe(false);
    expect(r.clock.blackMs).toBe(180_000 - 10_000 + 2_000);
    expect(r.clock.turnStartedAt).toBe(1_010_000);
  });

  it("flags when time is exhausted", () => {
    const running = { whiteMs: 5_000, blackMs: 1_000, turnStartedAt: 0 };
    expect(remainingMs(running, "b", "b", 2_000)).toBe(-1_000);
    expect(remainingMs(running, "w", "b", 2_000)).toBe(5_000);
    expect(clockAfterMove(running, "b", 2_000, 0).flagged).toBe(true);
  });

  it("a timeout is a draw if the winner cannot mate", () => {
    const loneKing = new Chess("8/8/8/4k3/8/8/4P3/4K3 w - - 0 1");
    expect(hasMatingMaterial(loneKing, "b")).toBe(false);
    expect(timeoutEnd(loneKing, "w")).toEqual({ result: "1/2-1/2", termination: "timeout_vs_insufficient_material" });
    expect(timeoutEnd(loneKing, "b")).toEqual({ result: "1-0", termination: "timeout" });
  });

  it("formats clocks", () => {
    expect(formatClock(180_000)).toBe("3:00");
    expect(formatClock(61_001)).toBe("1:02");
    expect(formatClock(9_450)).toBe("0:09.4");
    expect(formatClock(-5)).toBe("0:00.0");
    expect(formatClock(3_600_000)).toBe("1:00:00");
  });
});

describe("PGN", () => {
  it("builds a standard PGN with headers and result", () => {
    const pgn = buildPgn(
      { white: 'A "x"', black: "B", date: new Date("2026-12-13T10:00:00Z"), result: "0-1", termination: "checkmate", timeControl: "3+2" },
      ["f3", "e5", "g4", "Qh4#"],
    );
    expect(pgn).toContain(`[White "A 'x'"]`);
    expect(pgn).toContain('[Date "2026.12.13"]');
    expect(pgn).toContain('[TimeControl "180+2"]');
    expect(pgn).toContain("1. f3 e5 2. g4 Qh4# 0-1");
    const reloaded = new Chess();
    reloaded.loadPgn(pgn);
    expect(reloaded.isCheckmate()).toBe(true);
  });
});
