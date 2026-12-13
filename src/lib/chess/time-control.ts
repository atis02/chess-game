export type TimeControlId =
  | "unlimited"
  | "1+0"
  | "3+0"
  | "3+2"
  | "5+0"
  | "10+0"
  | "15+10";

export interface TimeControl {
  id: TimeControlId;
  label: string;
  category: "Unlimited" | "Bullet" | "Blitz" | "Rapid";
  /** Initial time per side in ms; null = no clock. */
  initialMs: number | null;
  incrementMs: number;
}

export const TIME_CONTROLS: readonly TimeControl[] = [
  { id: "unlimited", label: "Unlimited", category: "Unlimited", initialMs: null, incrementMs: 0 },
  { id: "1+0", label: "1+0", category: "Bullet", initialMs: 60_000, incrementMs: 0 },
  { id: "3+0", label: "3+0", category: "Blitz", initialMs: 180_000, incrementMs: 0 },
  { id: "3+2", label: "3+2", category: "Blitz", initialMs: 180_000, incrementMs: 2_000 },
  { id: "5+0", label: "5+0", category: "Blitz", initialMs: 300_000, incrementMs: 0 },
  { id: "10+0", label: "10+0", category: "Rapid", initialMs: 600_000, incrementMs: 0 },
  { id: "15+10", label: "15+10", category: "Rapid", initialMs: 900_000, incrementMs: 10_000 },
] as const;

export const TIME_CONTROL_IDS = TIME_CONTROLS.map((t) => t.id) as [TimeControlId, ...TimeControlId[]];

export function getTimeControl(id: string): TimeControl {
  return TIME_CONTROLS.find((t) => t.id === id) ?? TIME_CONTROLS[0];
}

export function formatClock(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 10_000) {
    // Show tenths under ten seconds, like Lichess.
    const s = Math.floor(clamped / 1000);
    const tenths = Math.floor((clamped % 1000) / 100);
    return `0:0${s}.${tenths}`;
  }
  const totalSeconds = Math.ceil(clamped / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const ss = s.toString().padStart(2, "0");
  if (h > 0) return `${h}:${m.toString().padStart(2, "0")}:${ss}`;
  return `${m}:${ss}`;
}
