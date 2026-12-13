"use client";

/** Tiny synthesized move sounds (no audio files to download). */
let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function knock(at: number, freq: number, dur: number, vol: number) {
  const a = audio();
  if (!a) return;
  const osc = a.createOscillator();
  const gain = a.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, a.currentTime + at);
  osc.frequency.exponentialRampToValueAtTime(freq * 0.55, a.currentTime + at + dur);
  gain.gain.setValueAtTime(0.0001, a.currentTime + at);
  gain.gain.exponentialRampToValueAtTime(vol, a.currentTime + at + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + at + dur);
  osc.connect(gain).connect(a.destination);
  osc.start(a.currentTime + at);
  osc.stop(a.currentTime + at + dur + 0.02);
}

export function playSound(kind: "move" | "capture" | "check" | "end") {
  switch (kind) {
    case "move":
      return knock(0, 420, 0.08, 0.25);
    case "capture":
      knock(0, 300, 0.1, 0.3);
      return knock(0.05, 520, 0.08, 0.2);
    case "check":
      knock(0, 660, 0.09, 0.22);
      return knock(0.1, 880, 0.12, 0.2);
    case "end":
      knock(0, 523, 0.18, 0.2);
      knock(0.15, 659, 0.18, 0.2);
      return knock(0.3, 784, 0.3, 0.2);
  }
}

/** Short haptic tap on phones that support it. */
export function vibrate(ms = 35) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore
  }
}
