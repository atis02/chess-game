"use client";

import { useMemo, useState, type CSSProperties } from "react";
import { Chess } from "chess.js";
import { Chessboard, defaultPieces, type PieceRenderObject } from "react-chessboard";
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
  /** Perspective ("3D") board instead of the flat one. */
  view3d?: boolean;
  /** Arrows to draw (e.g. the engine's best move). */
  arrows?: { from: string; to: string; color?: string }[];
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
// Castling gets its own amber colour so it is easy to spot.
const CASTLE_DEST: CSSProperties = {
  background:
    "radial-gradient(rgba(255, 186, 40, 0.95) 0 21%, rgba(255, 186, 40, 0.28) 22% 100%)",
  cursor: "pointer",
};
const CASTLE_ROOK: CSSProperties = {
  boxShadow: "inset 0 0 0 4px rgba(255, 186, 40, 0.9)",
  backgroundColor: "rgba(255, 186, 40, 0.22)",
  cursor: "pointer",
};
const CASTLE_LAST: CSSProperties = { backgroundColor: "rgba(255, 170, 30, 0.5)" };

interface Dest {
  to: string;
  capture: boolean;
  promotion: boolean;
  castle: boolean;
}

/** Rook squares involved in a castling move that lands the king on `kingTo`. */
function castlingRook(kingTo: string): { from: string; to: string } | null {
  const rank = kingTo[1];
  if (kingTo[0] === "g") return { from: `h${rank}`, to: `f${rank}` };
  if (kingTo[0] === "c") return { from: `a${rank}`, to: `d${rank}` };
  return null;
}

/** Pieces that "stand up" on the tilted 3D board. */
const pieces3d: PieceRenderObject = Object.fromEntries(
  Object.entries(defaultPieces).map(([key, Piece]) => [
    key,
    (props?: { fill?: string; square?: string; svgStyle?: CSSProperties }) => (
      <div
        style={{
          width: "100%",
          height: "100%",
          transform: "translateY(-14%) scaleY(1.32)",
          transformOrigin: "50% 100%",
          filter: "drop-shadow(0 7px 3px rgba(0,0,0,0.45))",
          pointerEvents: "none",
        }}
      >
        {Piece({ ...props, svgStyle: { width: "100%", height: "100%" } })}
      </div>
    ),
  ]),
);

/** Interactive chessboard: drag-and-drop and tap-to-move, legal-move hints, promotion picker. */
export function Board({
  fen,
  orientation,
  playerColor,
  interactive,
  lastMove,
  onMove,
  view3d = false,
  arrows,
  id = "board",
  className,
}: BoardProps) {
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

  const { legalFrom, castleByRook } = useMemo(() => {
    const map = new Map<string, Dest[]>();
    // Tapping/dropping the king on its own rook also castles: rook square → king destination.
    const byRook = new Map<string, string>();
    if (!canMove) return { legalFrom: map, castleByRook: byRook };
    for (const m of chess.moves({ verbose: true })) {
      const list = map.get(m.from) ?? [];
      if (!list.some((x) => x.to === m.to)) {
        const castle = m.isKingsideCastle() || m.isQueensideCastle();
        list.push({ to: m.to, capture: m.isCapture(), promotion: m.isPromotion(), castle });
        if (castle) {
          const rook = castlingRook(m.to);
          if (rook) byRook.set(rook.from, m.to);
        }
      }
      map.set(m.from, list);
    }
    return { legalFrom: map, castleByRook: byRook };
  }, [chess, canMove]);

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    if (lastMove) {
      const moved = chess.get(lastMove.to as never);
      const wasCastle =
        moved?.type === "k" && Math.abs(lastMove.from.charCodeAt(0) - lastMove.to.charCodeAt(0)) === 2;
      const rook = wasCastle ? castlingRook(lastMove.to) : null;
      if (rook) {
        for (const s of [lastMove.from, lastMove.to, rook.from, rook.to]) styles[s] = CASTLE_LAST;
      } else {
        styles[lastMove.from] = LAST_MOVE;
        styles[lastMove.to] = LAST_MOVE;
      }
    }
    if (chess.inCheck()) {
      const [king] = chess.findPiece({ type: "k", color: chess.turn() });
      if (king) styles[king] = { ...styles[king], ...CHECK };
    }
    if (selected) {
      styles[selected] = { ...styles[selected], ...SELECTED };
      for (const d of legalFrom.get(selected) ?? []) {
        styles[d.to] = { ...styles[d.to], ...(d.castle ? CASTLE_DEST : d.capture ? CAPTURE : DOT) };
        if (d.castle) {
          const rook = castlingRook(d.to);
          if (rook) styles[rook.from] = { ...styles[rook.from], ...CASTLE_ROOK };
        }
      }
    }
    return styles;
  }, [lastMove, chess, selected, legalFrom]);

  function resolveTarget(from: string, to: string): string {
    const isKing = chess.get(from as never)?.type === "k";
    if (isKing && castleByRook.has(to) && legalFrom.get(from)?.some((d) => d.to === castleByRook.get(to))) {
      return castleByRook.get(to)!;
    }
    return to;
  }

  function attempt(from: string, rawTo: string): boolean {
    const to = resolveTarget(from, rawTo);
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

  const board = (
    <Chessboard
      options={{
        id,
        position: fen,
        boardOrientation: orientation,
        pieces: view3d ? pieces3d : undefined,
        // On the tilted board, moves are made by tapping (more precise than dragging).
        allowDragging: canMove && !view3d,
        allowAutoScroll: false,
        allowDrawingArrows: !view3d,
        ...(arrows?.length
          ? { arrows: arrows.map((a) => ({ startSquare: a.from, endSquare: a.to, color: a.color ?? "rgba(21, 120, 27, 0.8)" })) }
          : {}),
        animationDurationInMs: 180,
        squareStyles,
        darkSquareStyle: { backgroundColor: view3d ? "#7a5a3a" : "var(--board-dark)" },
        lightSquareStyle: { backgroundColor: view3d ? "#e3c9a0" : "var(--board-light)" },
        dropSquareStyle: { boxShadow: "inset 0 0 1px 4px rgba(255,255,255,0.45)" },
        boardStyle: view3d
          ? { borderRadius: "2px" }
          : { borderRadius: "6px", overflow: "hidden", boxShadow: "0 10px 30px rgba(0,0,0,0.45)" },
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
            const target = resolveTarget(selected, square);
            if (legalFrom.get(selected)?.some((d) => d.to === target)) {
              attempt(selected, square);
              return;
            }
          }
          setSelected(isMine(piece?.pieceType) && legalFrom.has(square) ? square : null);
        },
      }}
    />
  );

  return (
    <div
      className={cn("relative w-full select-none [-webkit-tap-highlight-color:transparent]", className)}
      // Keep the page from scrolling/bouncing while touching the board.
      style={{ touchAction: "none" }}
      data-testid="chessboard"
      data-fen={fen}
      data-view={view3d ? "3d" : "2d"}
    >
      {view3d ? (
        <div className="relative -mt-[9%] mb-[3%]" style={{ perspective: "1100px", perspectiveOrigin: "50% 0%" }}>
          <div
            className="rounded-md p-[2.2%]"
            style={{
              transform: "rotateX(30deg)",
              transformOrigin: "50% 100%",
              background: "linear-gradient(160deg, #6b4423 0%, #4a2c15 55%, #3a210f 100%)",
              boxShadow: "0 14px 0 #2a170a, 0 30px 40px rgba(0,0,0,0.65), inset 0 1px 0 rgba(255,255,255,0.15)",
            }}
          >
            {board}
          </div>
        </div>
      ) : (
        board
      )}

      {promotion && (
        <div
          className="absolute inset-0 z-20 flex items-center justify-center rounded-md bg-black/55 backdrop-blur-[1px]"
          onClick={() => setPromotion(null)}
          role="dialog"
          aria-label="Выберите фигуру для превращения"
        >
          <div className="rounded-xl bg-popover p-3 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 text-center text-sm text-muted-foreground">Превратить пешку в:</div>
            <div className="flex gap-2">
              {(["q", "r", "b", "n"] as const).map((p) => {
                const key = `${promotionColor}${p.toUpperCase()}`;
                const Piece = defaultPieces[key];
                return (
                  <button
                    key={p}
                    type="button"
                    data-testid={`promote-${p}`}
                    aria-label={{ q: "Ферзь", r: "Ладья", b: "Слон", n: "Конь" }[p]}
                    title={{ q: "Ферзь", r: "Ладья", b: "Слон", n: "Конь" }[p]}
                    className="size-16 cursor-pointer rounded-lg bg-[var(--board-light)] p-1 transition hover:scale-105 hover:bg-white sm:size-20"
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
        </div>
      )}
    </div>
  );
}
