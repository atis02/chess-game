"use client";

import { Chess } from "chess.js";
import { scoreToWhite, terminalEval, type PositionEval } from "@/lib/chess/review";
import type { Color } from "@/lib/chess/rules";

/**
 * Stockfish 19 (lite, single-threaded WASM) running in a Web Worker.
 * Files live in /public/engine (GPL-3.0, see COPYING-stockfish.txt).
 */
const ENGINE_URL = "/engine/stockfish-19-lite-single.js";
const CACHE_PREFIX = "pchess.engine.v1.";

export interface AnalyseOptions {
  /** Search depth per position (time cap per position applies too). */
  depth?: number;
  movetimeMs?: number;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

class Engine {
  private worker: Worker;
  private listeners = new Set<(line: string) => void>();

  constructor() {
    this.worker = new Worker(ENGINE_URL);
    this.worker.onmessage = (e: MessageEvent) => {
      const line = typeof e.data === "string" ? e.data : String(e.data);
      for (const l of this.listeners) l(line);
    };
  }

  send(cmd: string) {
    this.worker.postMessage(cmd);
  }

  waitFor(predicate: (line: string) => boolean, onLine?: (line: string) => void, timeoutMs = 30_000): Promise<string> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.listeners.delete(fn);
        reject(new Error("Движок не отвечает."));
      }, timeoutMs);
      const fn = (line: string) => {
        onLine?.(line);
        if (predicate(line)) {
          clearTimeout(timer);
          this.listeners.delete(fn);
          resolve(line);
        }
      };
      this.listeners.add(fn);
    });
  }

  async init() {
    const ready = this.waitFor((l) => l === "uciok");
    this.send("uci");
    await ready;
    this.send("setoption name Hash value 32");
    const ok = this.waitFor((l) => l === "readyok");
    this.send("isready");
    await ok;
  }

  async evaluate(fen: string, depth: number, movetimeMs: number): Promise<PositionEval> {
    const side = fen.split(" ")[1] === "b" ? "b" : ("w" as Color);
    let score: { kind: "cp" | "mate"; value: number } | null = null;
    const done = this.waitFor(
      (l) => l.startsWith("bestmove"),
      (l) => {
        if (!l.startsWith("info") || l.includes(" lowerbound") || l.includes(" upperbound")) return;
        const m = / score (cp|mate) (-?\d+)/.exec(l);
        if (m) score = { kind: m[1] as "cp" | "mate", value: Number(m[2]) };
      },
      movetimeMs + 15_000,
    );
    this.send(`position fen ${fen}`);
    this.send(`go depth ${depth} movetime ${movetimeMs}`);
    const line = await done;
    const best = line.split(" ")[1];
    const s = score as { kind: "cp" | "mate"; value: number } | null;
    return {
      e: s ? scoreToWhite(s.kind, s.value, side) : 0,
      b: best && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(best) ? best : null,
    };
  }

  terminate() {
    this.worker.terminate();
    this.listeners.clear();
  }
}

/** Cached analysis for a finished game (positions never change once it is over). */
export function cachedAnalysis(gameId: string, positions: number): PositionEval[] | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + gameId);
    const parsed = raw ? (JSON.parse(raw) as PositionEval[]) : null;
    return parsed && parsed.length === positions ? parsed : null;
  } catch {
    return null;
  }
}

function saveAnalysis(gameId: string, evals: PositionEval[]) {
  try {
    localStorage.setItem(CACHE_PREFIX + gameId, JSON.stringify(evals));
  } catch {
    // storage full: analysis simply runs again next time
  }
}

/** Evaluate every position of a game (start position first). */
export async function analyseGame(gameId: string, fens: string[], opts: AnalyseOptions = {}): Promise<PositionEval[]> {
  const cached = cachedAnalysis(gameId, fens.length);
  if (cached) return cached;

  const depth = opts.depth ?? 14;
  const movetime = opts.movetimeMs ?? 700;
  const engine = new Engine();
  const abort = () => engine.terminate();
  opts.signal?.addEventListener("abort", abort);
  try {
    await engine.init();
    const out: PositionEval[] = [];
    for (let i = 0; i < fens.length; i++) {
      if (opts.signal?.aborted) throw new DOMException("aborted", "AbortError");
      const terminal = terminalEval(fens[i]);
      if (terminal !== null) out.push({ e: terminal, b: null });
      else out.push(await engine.evaluate(fens[i], depth, movetime));
      opts.onProgress?.(i + 1, fens.length);
    }
    saveAnalysis(gameId, out);
    return out;
  } finally {
    opts.signal?.removeEventListener("abort", abort);
    engine.terminate();
  }
}

/** FENs of every position in a game given its UCI moves. */
export function positionsOf(ucis: string[]): string[] {
  const chess = new Chess();
  const list = [chess.fen()];
  for (const u of ucis) {
    chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    list.push(chess.fen());
  }
  return list;
}
