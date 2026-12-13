"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Chess, type Square } from "chess.js";
import { Chessboard, defaultPieces } from "react-chessboard";
import type { Color } from "@/lib/chess/rules";
import { cn } from "@/lib/utils";

export interface BoardProps {
  fen: string;
  orientation: "white" | "black";
  /** Color the local player may move, or null for a read-only board. */
  playerColor: Color | null;
  interactive: boolean;
  lastMove?: { from: string; to: string } | null;
  onMove?: (from: string, to: string, promotion?: string) => boolean;
  id?: string;
  className?: string;
}

const LAST_MOVE: CSSProperties = { backgroundColor: "rgba(155, 199, 0, 0.41)" };
const SELECTED: CSSProperties = { backgroundColor: "rgba(20, 85, 30, 0.5)" };
const DOT: CSSProperties = {
  background: "radial-gradient(rgba(20, 85, 30, 0.55) 19%, rgba(0, 0, 0, 0) 20%)",
  cursor: "pointer",
};
const CAPTURE: CSSProperties = {
  background: "radial-gradient(transparent 0%, transparent 79%, rgba(20, 85, 0, 0.35) 80%)",
  cursor: "pointer",
};
const CHECK: CSSProperties = {
  background:
    "radial-gradient(ellipse at center, rgb(255, 0, 0) 0%, rgb(231, 0, 0) 25%, rgba(169, 0, 0, 0) 89%, rgba(158, 0, 0, 0) 100%)",
};

/** Interactive chessboard: drag-and-drop and click-to-move, legal-move hints, promotion picker. */
export function Board({ fen, orientation, playerColor, interactive, lastMove, onMove, id = "board", className }: BoardProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [lastFen, setLastFen] = useState(fen);

  // Clear any selection whenever the position changes (derived-state pattern).
  if (fen !== lastFen) {
    setLastFen(fen);
    setSelected(null);
    setPromotion(null);
  }

  const chess = useMemo(() => {
    try {
      return new Chess(fen);
    } catch {
      return new Chess();
    }
  }, [fen]);

  const canMove = interactive && playerColor !== null && chess.turn() === playerColor;

  const legalFrom = useMemo(() => {
    const map = new Map<string, { to: string; capture: boolean; promotion: boolean }[]>();
    if (!canMove) return map;
    for (const m of chess.moves({ verbose: true })) {
      const list = map.get(m.from) ?? [];
      if (!list.some((x) => x.to === m.to)) {
        list.push({ to: m.to, capture: m.isCapture(), promotion: m.isPromotion() });
      }
      map.set(m.from, list);
    }
    return map;
  }, [chess, canMove]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (lastMove) {
      styles[lastMove.from] = LAST_MOVE;
      styles[lastMove.to] = LAST_MOVE;
    }
    if (chess.inCheck()) {
      const [king] = chess.findPiece({ type: "k", color: chess.turn() });
      if (king) styles[king] = { ...styles[king], ...CHECK };
    }
    if (selected) {
      styles[selected] = { ...styles[selected], ...SELECTED };
      for (const d of legalFrom.get(selected) ?? []) {
        styles[d.to] = { ...styles[d.to], ...(d.capture ? CAPTURE : DOT) };
      }
    }
    return styles;
  }, [lastMove, chess, selected, legalFrom]);

  function attempt(from: string, to: string): boolean {
    const dest = legalFrom.get(from)?.find((d) => d.to === to);
    if (!dest) return false;
    if (dest.promotion) {
      setPromotion({ from, to });
      return false;
    }
    setSelected(null);
    return onMove?.(from, to) ?? false;
  }

  function isMine(pieceType: string | undefined) {
    return !!pieceType && playerColor !== null && pieceType[0] === playerColor;
  }

  const promotionColor = playerColor ?? "w";

  return (
    <div className={cn("relative w-full select-none", className)} data-testid="chessboard" data-fen={fen}>
      <Chessboard
        options={{
          id,
          position: fen,
          boardOrientation: orientation,
          allowDragging: canMove,
          allowDrawingArrows: true,
          animationDurationInMs: 180,
          squareStyles,
          darkSquareStyle: { backgroundColor: "var(--board-dark)" },
          lightSquareStyle: { backgroundColor: "var(--board-light)" },
          dropSquareStyle: { boxShadow: "inset 0 0 1px 4px rgba(255,255,255,0.45)" },
          boardStyle: { borderRadius: "6px", overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,0.45)" },
          canDragPiece: ({ piece }) => canMove && isMine(piece.pieceType),
          onPieceDrag: ({ square }) => {
            if (square) setSelected(square);
          },
          onPieceDrop: ({ sourceSquare, targetSquare }) => {
            if (!targetSquare || targetSquare === sourceSquare) return false;
            return attempt(sourceSquare, targetSquare);
          },
          onSquareClick: ({ square, piece }) => {
            if (!canMove) return;
            if (selected) {
              if (square === selected) return setSelected(null);
              if (legalFrom.get(selected)?.some((d) => d.to === square)) {
                attempt(selected, square);
                return;
              }
            }
            setSelected(isMine(piece?.pieceType) && legalFrom.has(square) ? square : null);
          },
        }}
      />

      {promotion && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/55 backdrop-blur-[1px]"
          onClick={() => setPromotion(null)}
          role="dialog"
          aria-label="Choose promotion piece"
        >
          <div className="flex gap-2 rounded-xl bg-popover p-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            {(["q", "r", "b", "n"] as const).map((p) => {
              const key = `${promotionColor}${p.toUpperCase()}`;
              const Piece = defaultPieces[key];
              return (
                <button
                  key={p}
                  type="button"
                  data-testid={`promote-${p}`}
                  aria-label={{ q: "Queen", r: "Rook", b: "Bishop", n: "Knight" }[p]}
                  className="size-16 rounded-lg bg-[var(--board-light)] p-1 transition hover:scale-105 hover:bg-white sm:size-20 cursor-pointer"
                  onClick={() => {
                    const { from, to } = promotion;
                    setPromotion(null);
                    setSelected(null);
                    onMove?.(from, to, p);
                  }}
                >
                  {Piece?.()}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function isSquare(s: string): s is Square {
  return /^[a-h][1-8]$/.test(s);
}
