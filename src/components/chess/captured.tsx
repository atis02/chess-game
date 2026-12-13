import { defaultPieces } from "react-chessboard";
import type { Color } from "@/lib/chess/rules";

const START: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ORDER = ["q", "r", "b", "n", "p"];

function countPieces(fen: string) {
  const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } } as Record<
    Color,
    Record<string, number>
  >;
  for (const ch of fen.split(" ")[0]) {
    const lower = ch.toLowerCase();
    if (!(lower in START)) continue;
    const color: Color = ch === lower ? "b" : "w";
    counts[color][lower]++;
  }
  return counts;
}

/** Pieces captured *by* `color` (i.e. missing opponent pieces) and the material lead. */
export function capturedBy(fen: string, color: Color) {
  const counts = countPieces(fen);
  const opp: Color = color === "w" ? "b" : "w";
  const pieces: string[] = [];
  for (const t of ORDER) {
    const missing = Math.max(0, START[t] - counts[opp][t]);
    for (let i = 0; i < missing; i++) pieces.push(t);
  }
  const material = (c: Color) => Object.entries(counts[c]).reduce((s, [t, n]) => s + VALUE[t] * n, 0);
  return { pieces, advantage: material(color) - material(opp) };
}

export function CapturedPieces({ fen, color }: { fen: string; color: Color }) {
  const { pieces, advantage } = capturedBy(fen, color);
  const oppColor = color === "w" ? "b" : "w";
  return (
    <div className="flex h-5 items-center gap-1 text-xs text-muted-foreground" aria-label="Captured pieces">
      <div className="flex items-center">
        {pieces.map((t, i) => {
          const Piece = defaultPieces[`${oppColor}${t.toUpperCase()}`];
          const prev = pieces[i - 1];
          return (
            <span key={i} className={prev && prev !== t ? "ml-1 size-4.5" : "-ml-1.5 first:ml-0 size-4.5"}>
              {Piece?.({ svgStyle: { width: "100%", height: "100%" } })}
            </span>
          );
        })}
      </div>
      {advantage > 0 && <span className="ml-1 font-medium text-foreground/70">+{advantage}</span>}
    </div>
  );
}
