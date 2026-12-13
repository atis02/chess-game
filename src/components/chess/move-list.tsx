"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface MoveListProps {
  moves: { san: string }[];
  /** Index of the highlighted ply (0-based), or -1 for none. */
  activePly?: number;
  onSelect?: (ply: number) => void;
  pendingSan?: string | null;
  className?: string;
}

/** Two-column SAN move list, Lichess style. */
export function MoveList({ moves, activePly, onSelect, pendingSan, className }: MoveListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const all = pendingSan ? [...moves.map((m) => m.san), pendingSan] : moves.map((m) => m.san);
  const active = activePly ?? all.length - 1;

  useEffect(() => {
    const el = scroller.current?.querySelector<HTMLElement>("[data-active='true']");
    el?.scrollIntoView({ block: "nearest" });
  }, [active, all.length]);

  if (all.length === 0) {
    return (
      <div className={cn("p-4 text-center text-sm text-muted-foreground", className)} data-testid="move-list">
        No moves yet
      </div>
    );
  }

  const rows: { n: number; w?: string; b?: string }[] = [];
  for (let i = 0; i < all.length; i += 2) rows.push({ n: i / 2 + 1, w: all[i], b: all[i + 1] });

  const cell = (san: string | undefined, ply: number) => {
    if (!san) return <div />;
    const isPending = pendingSan && ply === all.length - 1;
    return (
      <button
        type="button"
        data-active={ply === active}
        disabled={!onSelect}
        onClick={() => onSelect?.(ply)}
        className={cn(
          "truncate rounded-sm px-2 py-1 text-left text-sm font-medium transition-colors",
          onSelect && "cursor-pointer hover:bg-accent",
          ply === active ? "bg-primary/25 text-foreground" : "text-foreground/85",
          isPending && "opacity-60 italic",
        )}
      >
        {san}
      </button>
    );
  };

  return (
    <div ref={scroller} className={cn("scroll-thin overflow-y-auto", className)} data-testid="move-list">
      <div className="grid grid-cols-[2.75rem_1fr_1fr] gap-y-0.5">
        {rows.map((r) => (
          <div key={r.n} className="contents">
            <div className="flex items-center justify-end bg-black/15 pr-2 text-xs text-muted-foreground">{r.n}</div>
            {cell(r.w, (r.n - 1) * 2)}
            {cell(r.b, (r.n - 1) * 2 + 1)}
          </div>
        ))}
      </div>
    </div>
  );
}
