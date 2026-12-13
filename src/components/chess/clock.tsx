"use client";

import { useEffect, useRef, useState } from "react";
import { formatClock } from "@/lib/chess/time-control";
import { cn } from "@/lib/utils";

interface ClockProps {
  /** Stored remaining time (ms) from the server. */
  baseMs: number;
  /** Epoch ms (server clock) when this side's turn started, or null if not running. */
  runningSince: number | null;
  serverNow: () => number;
  onFlag?: () => void;
  className?: string;
  testId?: string;
}

/**
 * Display-only clock. The authoritative time lives on the server
 * (turn_started_at + remaining ms); this merely renders it with an estimate
 * of the server's current time.
 */
export function Clock({ baseMs, runningSince, serverNow, onFlag, className, testId }: ClockProps) {
  const [, setTick] = useState(0);
  const flagged = useRef(false);

  useEffect(() => {
    if (runningSince === null) return;
    const id = setInterval(() => setTick((t) => t + 1), 100);
    return () => clearInterval(id);
  }, [runningSince]);

  const remaining = runningSince === null ? baseMs : baseMs - Math.max(0, serverNow() - runningSince);

  useEffect(() => {
    if (runningSince !== null && remaining <= 0 && !flagged.current) {
      flagged.current = true;
      onFlag?.();
    }
    if (remaining > 0) flagged.current = false;
  });

  const running = runningSince !== null;
  const low = remaining < 20_000;
  return (
    <div
      data-testid={testId}
      className={cn(
        "min-w-[6.5rem] rounded-md px-3 py-1.5 text-right font-mono text-2xl font-semibold tabular-nums tracking-tight transition-colors sm:text-3xl",
        running ? "bg-[#e9e7e1] text-[#1d1b18]" : "bg-black/25 text-foreground/70",
        running && low && "bg-[#a63c2a] text-white",
        className,
      )}
    >
      {formatClock(remaining)}
    </div>
  );
}
