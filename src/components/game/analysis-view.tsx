"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  ArrowLeft,
  Bot,
  ChevronFirst,
  ChevronLast,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  GraduationCap,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/client/api";
import { consumeResumeFragment, credentialFor } from "@/lib/client/identity";
import { downloadText, pgnFilename } from "@/lib/client/browser";
import { setPref, usePrefs } from "@/lib/client/prefs";
import { analyseGame, cachedAnalysis, positionsOf } from "@/lib/client/engine";
import { terminationText, type Color } from "@/lib/chess/rules";
import {
  CLASS_LABEL,
  CLASS_MARK,
  MATE,
  reviewGame,
  winChances,
  type MoveClass,
  type MoveVerdict,
  type PositionEval,
} from "@/lib/chess/review";
import { getTimeControl } from "@/lib/chess/time-control";
import type { PlayerGameView, StoredCoachReport } from "@/lib/game/types";
import { Board } from "@/components/chess/board";
import { CapturedPieces } from "@/components/chess/captured";
import { MoveList } from "@/components/chess/move-list";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ErrorScreen, FullPageSpinner } from "./states";

const MARK_CLASS: Record<MoveClass, string> = {
  best: "",
  good: "",
  inaccuracy: "text-yellow-300",
  mistake: "text-orange-400",
  blunder: "text-red-400",
};

function evalText(cp: number): string {
  if (cp >= MATE - 1000) return `#${MATE - cp}`;
  if (cp <= -(MATE - 1000)) return `#-${MATE + cp}`;
  const p = cp / 100;
  return (p > 0 ? "+" : "") + p.toFixed(1);
}

/** Step-through review of a completed game, with Stockfish and the AI coach. */
export function AnalysisView() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<PlayerGameView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [ply, setPly] = useState(-1); // -1 = start position
  const [flipped, setFlipped] = useState(false);
  const prefs = usePrefs();

  const [evals, setEvals] = useState<PositionEval[] | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [coach, setCoach] = useState<{ report: StoredCoachReport | null; available: boolean } | null>(null);
  const [coachBusy, setCoachBusy] = useState(false);

  useEffect(() => {
    consumeResumeFragment(id);
    api
      .getGame(id, credentialFor(id))
      .then((v) => {
        setView(v);
        setPly(v.state.moves.length - 1);
      })
      .catch((e: ApiError) => setError(e));
  }, [id]);

  const ucis = useMemo(() => view?.state.moves.map((m) => m.uci) ?? [], [view]);
  const fens = useMemo(() => positionsOf(ucis), [ucis]);
  const finished = view?.state.status === "finished" || view?.state.status === "aborted";

  // Saved engine analysis and saved coach report.
  useEffect(() => {
    if (!view || !finished) return;
    const cached = cachedAnalysis(id, fens.length);
    if (cached) queueMicrotask(() => setEvals(cached));
    api
      .getCoach(id, credentialFor(id))
      .then(setCoach)
      .catch(() => setCoach({ report: null, available: false }));
  }, [view, finished, id, fens.length]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const review = useMemo(() => {
    if (!evals || evals.length !== ucis.length + 1) return null;
    try {
      return reviewGame(ucis, evals);
    } catch {
      return null;
    }
  }, [evals, ucis]);

  const total = ucis.length;
  const go = useCallback((p: number) => setPly(Math.max(-1, Math.min(total - 1, p))), [total]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.key === "ArrowLeft") go(ply - 1);
      else if (e.key === "ArrowRight") go(ply + 1);
      else if (e.key === "ArrowUp" || e.key === "Home") go(-1);
      else if (e.key === "ArrowDown" || e.key === "End") go(total - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, ply, total]);

  async function runEngine(): Promise<PositionEval[] | null> {
    if (evals) return evals;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setProgress({ done: 0, total: fens.length });
    try {
      const out = await analyseGame(id, fens, {
        signal: ctrl.signal,
        onProgress: (done, t) => setProgress({ done, total: t }),
      });
      setEvals(out);
      return out;
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast.error(`Анализ не удался: ${(e as Error).message}`);
      return null;
    } finally {
      setProgress(null);
    }
  }

  async function askCoach() {
    setCoachBusy(true);
    try {
      const ev = await runEngine();
      if (!ev) return;
      const report = await api.requestCoach(id, credentialFor(id), ev);
      setCoach({ report, available: true });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setCoachBusy(false);
    }
  }

  if (error) {
    return (
      <ErrorScreen
        title={error.status === 403 ? "Частная партия" : "Партия недоступна"}
        message={error.status === 403 ? "Разбор этой партии доступен только её участникам." : error.message}
      />
    );
  }
  if (!view) return <FullPageSpinner label="Загрузка партии…" />;

  const { state, you } = view;
  if (!finished) {
    return (
      <ErrorScreen title="Партия ещё идёт" message="Разбор откроется после окончания партии.">
        <Button asChild>
          <Link href={`/game/${id}`}>Вернуться к партии</Link>
        </Button>
      </ErrorScreen>
    );
  }

  const fen = fens[ply + 1];
  const uci = ply >= 0 ? ucis[ply] : undefined;
  const orientation: "white" | "black" = (you === "w") !== flipped ? "white" : "black";
  const top: Color = orientation === "white" ? "b" : "w";
  const bottom: Color = top === "w" ? "b" : "w";
  const nameOf = (c: Color) => (c === "w" ? state.white.name : state.black.name) ?? (c === "w" ? "Белые" : "Чёрные");
  const tc = getTimeControl(state.timeControl.id);

  const verdict = review && ply >= 0 ? review.moves[ply] : null;
  const bestHere = evals?.[ply + 1]?.b ?? null;
  const arrows = [
    ...(verdict?.bestUci
      ? [{ from: verdict.bestUci.slice(0, 2), to: verdict.bestUci.slice(2, 4), color: "rgba(255, 170, 30, 0.75)" }]
      : []),
    ...(bestHere ? [{ from: bestHere.slice(0, 2), to: bestHere.slice(2, 4) }] : []),
  ];
  const marks = review?.moves.map((m) => (CLASS_MARK[m.cls] ? { text: CLASS_MARK[m.cls], className: MARK_CLASS[m.cls] } : null));
  const currentEval = evals?.[ply + 1]?.e;

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-4 px-2 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:py-6">
      <section className="mx-auto flex w-full min-w-0 max-w-[min(100%,calc(100dvh-250px))] flex-col gap-2">
        <div className="flex items-center justify-between px-2">
          <span className="font-semibold">{nameOf(top)}</span>
          <CapturedPieces fen={fen} color={top} />
        </div>
        <div className="flex gap-1.5">
          {evals && <EvalBar cp={currentEval ?? 0} whiteBottom={orientation === "white"} />}
          <div className="min-w-0 flex-1">
            <Board
              id="analysis-board"
              fen={fen}
              orientation={orientation}
              playerColor={null}
              interactive={false}
              view3d={prefs.board3d}
              arrows={arrows}
              lastMove={uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4) } : null}
            />
          </div>
        </div>
        <div className="flex items-center justify-between px-2">
          <span className="font-semibold">{nameOf(bottom)}</span>
          <CapturedPieces fen={fen} color={bottom} />
        </div>
        <div className="mt-1 grid grid-cols-6 gap-2">
          <Button variant="secondary" onClick={() => go(-1)} aria-label="В начало"><ChevronFirst /></Button>
          <Button variant="secondary" onClick={() => go(ply - 1)} aria-label="Предыдущий ход"><ChevronLeft /></Button>
          <Button variant="secondary" onClick={() => go(ply + 1)} aria-label="Следующий ход"><ChevronRight /></Button>
          <Button variant="secondary" onClick={() => go(total - 1)} aria-label="В конец"><ChevronLast /></Button>
          <Button variant="secondary" onClick={() => setFlipped((f) => !f)} aria-label="Перевернуть доску"><RotateCcw /></Button>
          <Button variant="secondary" onClick={() => setPref("board3d", !prefs.board3d)} aria-label="2D / 3D">{prefs.board3d ? "2D" : "3D"}</Button>
        </div>
        {review && <MoveVerdictLine verdict={verdict} evalNow={currentEval} />}
        {review && evals && <EvalGraph evals={evals} ply={ply} onSelect={go} />}
      </section>

      <aside className="flex min-w-0 flex-col gap-3">
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <div className="text-xs uppercase tracking-wide text-muted-foreground">Разбор партии</div>
          <div className="mt-1 text-lg font-semibold text-foreground">
            {nameOf("w")} — {nameOf("b")}
          </div>
          <div className="mt-1 text-sm text-muted-foreground">
            {terminationText(state)} {state.result && <b className="ml-1 font-mono text-foreground">{state.result.replace(/1\/2/g, "½")}</b>}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {tc.id === "unlimited" ? "Без лимита" : `${tc.label} · ${tc.category}`} · {new Date(state.createdAt).toLocaleString()}
          </div>
        </div>

        <div className="rounded-xl border border-border/70 bg-card p-4" data-testid="engine-panel">
          {review ? (
            <div className="grid grid-cols-2 gap-3">
              {(["w", "b"] as Color[]).map((c) => {
                const s = c === "w" ? review.white : review.black;
                return (
                  <div key={c} className={cn("rounded-lg bg-black/20 p-3", c === you && "ring-1 ring-primary/60")}>
                    <div className="truncate text-xs text-muted-foreground">
                      {nameOf(c)} {c === you && "(вы)"}
                    </div>
                    <div className="text-2xl font-bold text-foreground" data-testid={`accuracy-${c}`}>
                      {s.accuracy}%
                    </div>
                    <div className="text-[11px] text-muted-foreground">точность</div>
                    <div className="mt-2 grid gap-0.5 text-xs">
                      <span className="text-yellow-300">?! неточности: {s.inaccuracies}</span>
                      <span className="text-orange-400">? ошибки: {s.mistakes}</span>
                      <span className="text-red-400">?? зевки: {s.blunders}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : progress ? (
            <div className="grid gap-2">
              <div className="flex items-center gap-2 text-sm text-foreground">
                <Loader2 className="size-4 animate-spin text-success" /> Компьютер анализирует партию… {progress.done}/
                {progress.total}
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-black/30">
                <div className="h-full bg-success transition-all" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
              </div>
            </div>
          ) : (
            <div className="grid gap-2">
              <p className="text-sm text-muted-foreground">
                Шахматный движок Stockfish проверит каждый ход прямо на вашем устройстве: найдёт ошибки и покажет лучшие
                ходы.
              </p>
              <Button onClick={() => void runEngine()} disabled={total === 0} data-testid="run-engine">
                <Cpu /> Анализ компьютера
              </Button>
            </div>
          )}
        </div>

        <CoachPanel
          coach={coach}
          busy={coachBusy}
          canAsk={state.status === "finished" && total >= 2}
          onAsk={() => void askCoach()}
          onJump={(p) => {
            go(p - 1);
            // On phones the board is above the report: bring it into view.
            if (window.innerWidth < 1024) window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        />

        <div className="rounded-xl border border-border/70 bg-card">
          <div className="px-4 py-2.5 text-sm font-semibold">Ходы</div>
          <MoveList
            moves={state.moves}
            activePly={ply}
            onSelect={go}
            marks={marks}
            className="max-h-[40vh] border-t border-border/60 p-1.5"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            onClick={() => downloadText(pgnFilename(state.white.name, state.black.name, state.createdAt), state.pgn)}
          >
            <Download /> Скачать PGN
          </Button>
          <Button asChild variant="secondary">
            <Link href={`/game/${id}`}>
              <ArrowLeft /> К партии
            </Link>
          </Button>
        </div>
        <p className="px-1 text-xs text-muted-foreground">
          Подсказка: листайте ходы стрелками ← → на клавиатуре. Зелёная стрелка — лучший ход в позиции, оранжевая — что
          стоило сыграть вместо сделанного хода.
        </p>
      </aside>
    </div>
  );
}

function MoveVerdictLine({ verdict, evalNow }: { verdict: MoveVerdict | null; evalNow?: number }) {
  if (!verdict) {
    return (
      <div className="rounded-lg bg-card px-3 py-2 text-sm text-muted-foreground">
        Начальная позиция · оценка {evalNow !== undefined ? evalText(evalNow) : "—"}
      </div>
    );
  }
  const moveNo = `${Math.ceil(verdict.ply / 2)}${verdict.color === "w" ? "." : "…"}`;
  const bad = verdict.cls === "inaccuracy" || verdict.cls === "mistake" || verdict.cls === "blunder";
  return (
    <div className="rounded-lg bg-card px-3 py-2 text-sm" data-testid="move-verdict">
      <span className="font-semibold text-foreground">
        {moveNo} {verdict.san}
        {CLASS_MARK[verdict.cls]}
      </span>{" "}
      <span className={cn("font-medium", bad ? MARK_CLASS[verdict.cls] : "text-success")}>{CLASS_LABEL[verdict.cls]}</span>
      <span className="text-muted-foreground"> · оценка {evalNow !== undefined ? evalText(evalNow) : "—"}</span>
      {verdict.bestSan && bad && (
        <div className="mt-0.5 text-muted-foreground">
          Лучше было <b className="text-foreground">{verdict.bestSan}</b>
        </div>
      )}
    </div>
  );
}

function EvalBar({ cp, whiteBottom }: { cp: number; whiteBottom: boolean }) {
  const white = 50 + 50 * winChances(cp);
  return (
    <div
      className={cn("relative w-3 shrink-0 overflow-hidden rounded-sm bg-[#3a3835] sm:w-4", !whiteBottom && "rotate-180")}
      title={`Оценка ${evalText(cp)}`}
      aria-label={`Оценка ${evalText(cp)}`}
    >
      <div className="absolute inset-x-0 bottom-0 bg-[#f0efe9] transition-[height] duration-300" style={{ height: `${white}%` }} />
    </div>
  );
}

function EvalGraph({ evals, ply, onSelect }: { evals: PositionEval[]; ply: number; onSelect: (p: number) => void }) {
  const w = 600;
  const h = 90;
  const n = Math.max(1, evals.length - 1);
  const y = (cp: number) => h / 2 - (winChances(cp) * h) / 2;
  const pts = evals.map((e, i) => `${(i / n) * w},${y(e.e)}`).join(" ");
  const cursor = ((ply + 1) / n) * w;
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-20 w-full cursor-pointer rounded-lg bg-[#3a3835]"
      preserveAspectRatio="none"
      role="img"
      aria-label="График оценки партии"
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onSelect(Math.round(((e.clientX - r.left) / r.width) * n) - 1);
      }}
    >
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill="#f0efe9" opacity="0.9" />
      <line x1="0" x2={w} y1={h / 2} y2={h / 2} stroke="#888" strokeWidth="0.5" />
      <line x1={cursor} x2={cursor} y1="0" y2={h} stroke="#629924" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function CoachPanel(props: {
  coach: { report: StoredCoachReport | null; available: boolean } | null;
  busy: boolean;
  canAsk: boolean;
  onAsk: () => void;
  onJump: (ply: number) => void;
}) {
  const { coach } = props;
  const r = coach?.report?.report;
  if (r) {
    return (
      <div className="grid gap-4 rounded-xl border border-primary/40 bg-card p-4" data-testid="coach-report">
        <div className="flex items-center gap-2 font-semibold text-foreground">
          <Bot className="size-5 text-success" /> Разбор от ИИ-тренера
        </div>
        <p className="text-sm text-foreground/90">{r.summary}</p>
        {r.opening && (
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Дебют</div>
            <p className="mt-1 text-sm text-foreground/90">{r.opening}</p>
          </div>
        )}
        {r.mistakes.length > 0 && (
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Где ты ошибся</div>
            <ol className="mt-2 grid gap-2">
              {r.mistakes.map((m, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => props.onJump(m.ply)}
                    className="w-full cursor-pointer rounded-lg bg-black/20 p-3 text-left text-sm hover:bg-black/30"
                  >
                    <div className="font-semibold text-orange-300">
                      Ход {Math.ceil(m.ply / 2)}: {m.title}
                    </div>
                    <div className="mt-1 text-foreground/85">{m.explanation}</div>
                    <div className="mt-1 text-success">Как надо: {m.better}</div>
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
        {r.strengths.length > 0 && (
          <div>
            <div className="text-xs uppercase tracking-wide text-muted-foreground">Что получилось хорошо</div>
            <ul className="mt-1 grid gap-1 text-sm text-foreground/90">
              {r.strengths.map((s, i) => (
                <li key={i}>👍 {s}</li>
              ))}
            </ul>
          </div>
        )}
        {r.repeated.length > 0 && (
          <div className="rounded-lg border border-orange-400/40 bg-orange-400/10 p-3 text-sm">
            <div className="font-semibold text-orange-300">Снова те же ошибки</div>
            <ul className="mt-1 grid gap-1 text-foreground/90">
              {r.repeated.map((s, i) => (
                <li key={i}>• {s}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="rounded-lg bg-primary/15 p-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <GraduationCap className="size-4 text-success" /> Запомни на следующие партии
          </div>
          <ul className="mt-2 grid gap-1.5 text-sm text-foreground/90">
            {r.lessons.map((s, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-success">{i + 1}.</span> {s}
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-2 rounded-xl border border-border/70 bg-card p-4" data-testid="coach-panel">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <Bot className="size-5 text-success" /> ИИ-тренер
      </div>
      {!props.canAsk ? (
        <p className="text-sm text-muted-foreground">Разбор от тренера доступен для завершённых партий хотя бы из пары ходов.</p>
      ) : coach && !coach.available ? (
        <p className="text-sm text-muted-foreground">
          ИИ-тренер ещё не подключён на сервере (нужен ключ ANTHROPIC_API_KEY). Анализ компьютера при этом работает.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Тренер разберёт твои ходы: где ошибся, почему, как надо было играть, и даст советы, чтобы не повторять ошибки.
            Учитывает советы из прошлых партий.
          </p>
          <Button onClick={props.onAsk} disabled={props.busy || !coach} data-testid="ask-coach">
            {props.busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {props.busy ? "Тренер думает… (до минуты)" : "Получить разбор от ИИ-тренера"}
          </Button>
        </>
      )}
    </div>
  );
}
