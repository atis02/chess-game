import { defaultPieces } from "react-chessboard";
import { cn } from "@/lib/utils";

/** Lightweight static board for thumbnails (no interactivity). */
export function MiniBoard({ fen, flipped = false, className }: { fen: string; flipped?: boolean; className?: string }) {
  const rows = fen.split(" ")[0].split("/");
  const squares: { piece: string | null; dark: boolean }[] = [];
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        for (let i = 0; i < Number(ch); i++, f++) squares.push({ piece: null, dark: (r + f) % 2 === 1 });
      } else {
        squares.push({ piece: (ch === ch.toUpperCase() ? "w" : "b") + ch.toUpperCase(), dark: (r + f) % 2 === 1 });
        f++;
      }
    }
  });
  const ordered = flipped ? [...squares].reverse() : squares;
  return (
    <div className={cn("grid aspect-square grid-cols-8 overflow-hidden rounded-sm shadow", className)} aria-hidden>
      {ordered.map((s, i) => {
        const Piece = s.piece ? defaultPieces[s.piece] : null;
        return (
          <div key={i} className="relative aspect-square" style={{ background: s.dark ? "var(--board-dark)" : "var(--board-light)" }}>
            {Piece && <div className="absolute inset-0">{Piece({ svgStyle: { width: "100%", height: "100%" } })}</div>}
          </div>
        );
      })}
    </div>
  );
}
