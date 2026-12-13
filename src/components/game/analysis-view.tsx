"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ChevronFirst, ChevronLast, ChevronLeft, ChevronRight, Download, RotateCcw } from "lucide-react";
import { Chess } from "chess.js";
import { api, ApiError } from "@/lib/client/api";
import { consumeResumeFragment, credentialFor } from "@/lib/client/identity";
import { downloadText, pgnFilename } from "@/lib/client/browser";
import { setPref, usePrefs } from "@/lib/client/prefs";
import { parseUci, START_FEN, terminationText } from "@/lib/chess/rules";
import { getTimeControl } from "@/lib/chess/time-control";
import type { PlayerGameView } from "@/lib/game/types";
import { Board } from "@/components/chess/board";
import { CapturedPieces } from "@/components/chess/captured";
import { MoveList } from "@/components/chess/move-list";
import { Button } from "@/components/ui/button";
import { ErrorScreen, FullPageSpinner } from "./states";

/** Step-through review of a completed game. */
export function AnalysisView() {
  const { id } = useParams<{ id: string }>();
  const [view, setView] = useState<PlayerGameView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [ply, setPly] = useState(-1); // -1 = start position
  const [flipped, setFlipped] = useState(false);
  const prefs = usePrefs();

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

  const fens = useMemo(() => {
    if (!view) return [START_FEN];
    const chess = new Chess();
    const list = [START_FEN];
    for (const m of view.state.moves) {
      chess.move(parseUci(m.uci));
      list.push(chess.fen());
    }
    return list;
  }, [view]);

  const total = view?.state.moves.length ?? 0;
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
  if (state.status !== "finished" && state.status !== "aborted") {
    return (
      <ErrorScreen title="Партия ещё идёт" message="Разбор откроется после окончания партии.">
        <Button asChild>
          <Link href={`/game/${id}`}>Вернуться к партии</Link>
        </Button>
      </ErrorScreen>
    );
  }

  const fen = fens[ply + 1];
  const uci = ply >= 0 ? state.moves[ply]?.uci : undefined;
  const orientation: "white" | "black" = (you === "w") !== flipped ? "white" : "black";
  const top = orientation === "white" ? "b" : "w";
  const bottom = top === "w" ? "b" : "w";
  const nameOf = (c: "w" | "b") => (c === "w" ? state.white.name : state.black.name) ?? (c === "w" ? "Белые" : "Чёрные");
  const tc = getTimeControl(state.timeControl.id);

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-4 px-2 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:py-6">
      <section className="mx-auto flex w-full max-w-[min(100%,calc(100dvh-250px))] flex-col gap-2">
        <div className="flex items-center justify-between px-2">
          <span className="font-semibold">{nameOf(top)}</span>
          <CapturedPieces fen={fen} color={top} />
        </div>
        <Board
          id="analysis-board"
          fen={fen}
          orientation={orientation}
          playerColor={null}
          interactive={false}
          view3d={prefs.board3d}
          lastMove={uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4) } : null}
        />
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
        <div className="rounded-xl border border-border/70 bg-card">
          <div className="px-4 py-2.5 text-sm font-semibold">Ходы</div>
          <MoveList
            moves={state.moves}
            activePly={ply}
            onSelect={go}
            className="max-h-[50vh] border-t border-border/60 p-1.5"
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
        <p className="px-1 text-xs text-muted-foreground">Подсказка: листайте ходы стрелками ← → на клавиатуре.</p>
      </aside>
    </div>
  );
}
