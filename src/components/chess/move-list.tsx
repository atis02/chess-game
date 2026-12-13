"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

interface MoveListProps {
  moves: { san: string }[];
  /** Index of the highlighted ply (0-based), or -1 for none. */
  activePly?: number;
  onSelect?: (ply: number) => void;
  pendingSan?: string | null;
  /** Optional per-ply annotation ("?!", "?", "??") with a colour class. */
  marks?: ({ text: string; className: string } | null)[];
  className?: string;
}

/**
 * Scroll `child` into view inside `container` only. Unlike element.scrollIntoView,
 * this never scrolls the page itself (which made the board jump on phones).
 */
function scrollWithin(container: HTMLElement, child: HTMLElement, axis: "x" | "y") {
  const c = container.getBoundingClientRect();
  const r = child.getBoundingClientRect();
  if (axis === "y") {
    if (r.top < c.top) container.scrollTop -= c.top - r.top + 4;
    else if (r.bottom > c.bottom) container.scrollTop += r.bottom - c.bottom + 4;
  } else {
    if (r.left < c.left) container.scrollLeft -= c.left - r.left + 8;
    else if (r.right > c.right) container.scrollLeft += r.right - c.right + 8;
  }
}

/** Two-column SAN move list, Lichess style. */
export function MoveList({ moves, activePly, onSelect, pendingSan, marks, className }: MoveListProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const all = pendingSan ? [...moves.map((m) => m.san), pendingSan] : moves.map((m) => m.san);
  const active = activePly ?? all.length - 1;

  useEffect(() => {
    const box = scroller.current;
    const el = box?.querySelector<HTMLElement>("[data-active='true']");
    if (box && el) scrollWithin(box, el, "y");
  }, [active, all.length]);

  if (all.length === 0) {
    return (
      <div className={cn("p-4 text-center text-sm text-muted-foreground", className)} data-testid="move-list">
        Ходов пока нет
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
          isPending && "italic opacity-60",
        )}
      >
        {san}
        {marks?.[ply] && <span className={cn("ml-1 font-bold", marks[ply]!.className)}>{marks[ply]!.text}</span>}
      </button>
    );
  };

  return (
    <div ref={scroller} className={cn("scroll-thin overflow-y-auto overscroll-contain", className)} data-testid="move-list">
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

/** One-line, horizontally scrolling move list for phones (always shows the latest move). */
export function MoveStrip({ moves, pendingSan, className }: { moves: { san: string }[]; pendingSan?: string | null; className?: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const all = pendingSan ? [...moves.map((m) => m.san), pendingSan] : moves.map((m) => m.san);

  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollLeft = box.scrollWidth;
  }, [all.length]);

  return (
    <div
      ref={scroller}
      className={cn(
        "scroll-thin flex h-8 items-center gap-1 overflow-x-auto overscroll-contain whitespace-nowrap rounded-md bg-card/70 px-2 text-sm",
        className,
      )}
      data-testid="move-strip"
    >
      {all.length === 0 && <span className="text-muted-foreground">Ходов пока нет</span>}
      {all.map((san, i) => (
        <span key={i} className="flex items-center gap-1">
          {i % 2 === 0 && <span className="text-xs text-muted-foreground">{i / 2 + 1}.</span>}
          <span
            className={cn(
              "rounded px-1 font-medium",
              i === all.length - 1 ? "bg-primary/30 text-foreground" : "text-foreground/80",
              pendingSan && i === all.length - 1 && "italic opacity-60",
            )}
          >
            {san}
          </span>
        </span>
      ))}
    </div>
  );
}
