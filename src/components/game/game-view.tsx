"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Box,
  ChevronDown,
  Copy,
  Download,
  FlagTriangleRight,
  Handshake,
  Link2,
  Loader2,
  Microscope,
  Plus,
  Repeat2,
  RotateCcw,
  Scale,
  ShieldCheck,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Chess } from "chess.js";
import { opposite, terminationText, type Color } from "@/lib/chess/rules";
import { getTimeControl } from "@/lib/chess/time-control";
import { useGame, type ConnectionStatus, type PendingMove } from "@/hooks/use-game";
import { useClientValue } from "@/hooks/use-client-value";
import { api } from "@/lib/client/api";
import { credentialFor, getSeat, inviteLink, resumeLink, saveSeat } from "@/lib/client/identity";
import { copyText, downloadText, pgnFilename } from "@/lib/client/browser";
import { setPref, usePrefs } from "@/lib/client/prefs";
import { playSound, vibrate } from "@/lib/client/sound";
import type { PublicGameState } from "@/lib/game/types";
import { Board } from "@/components/chess/board";
import { Clock } from "@/components/chess/clock";
import { CapturedPieces } from "@/components/chess/captured";
import { MoveList, MoveStrip } from "@/components/chess/move-list";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ErrorScreen, FullPageSpinner } from "./states";
import { IncomingCallBanner, VideoCallButton, VideoCallWindow } from "./video-call";
import { useVideoCall } from "@/hooks/use-video-call";

const colorName = (c: Color) => (c === "w" ? "белыми" : "чёрными");

export function GameView({ gameId, onForbidden }: { gameId: string; onForbidden: () => void }) {
  const g = useGame(gameId, true);
  const prefs = usePrefs();
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    if (g.error?.status === 403) onForbidden();
  }, [g.error, onForbidden]);

  useGameFeedback(g.view?.state ?? null, g.view?.you ?? null, g.pending, prefs.sound);

  // Video call: available once both players are seated.
  const seated = !!g.view && g.view.state.white.joined && g.view.state.black.joined;
  const call = useVideoCall({ gameId, channel: g.view?.channel, you: g.view?.you, enabled: seated });

  if (g.error && g.error.status !== 403) {
    return (
      <ErrorScreen title={g.error.status === 404 ? "Партия не найдена" : "Что-то пошло не так"} message={g.error.message}>
        <Button onClick={() => void g.refresh()}>Попробовать снова</Button>
      </ErrorScreen>
    );
  }
  if (!g.view) {
    return <FullPageSpinner label={g.conn === "offline" ? "Нет связи с сервером — повторяем…" : "Загрузка партии…"} />;
  }

  const { state, you } = g.view;
  const fen = g.pending?.fen ?? state.fen;
  const lastUci = state.moves.at(-1)?.uci;
  const lastMove = g.pending
    ? { from: g.pending.from, to: g.pending.to }
    : lastUci
      ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) }
      : null;
  const orientation: "white" | "black" = (you === "w") !== flipped ? "white" : "black";
  const bottom: Color = orientation === "white" ? "w" : "b";
  const top = opposite(bottom);
  const interactive = state.status === "active" && !g.pending;
  const opponentName = (you === "w" ? state.black.name : state.white.name) || "Соперник";

  const playerBar = (color: Color, position: "top" | "bottom") => (
    <PlayerBar
      state={state}
      color={color}
      fen={fen}
      isYou={color === you}
      online={color === you ? true : g.opponentOnline}
      pendingTurn={g.pending ? opposite(you) : null}
      serverNow={g.serverNow}
      onFlag={() => void g.doAction("claim_timeout")}
      position={position}
    />
  );

  const controls = (
    <ControlsPanel
      state={state}
      you={you}
      busy={g.busyAction}
      onAction={g.doAction}
      onFlip={() => setFlipped((f) => !f)}
      gameId={gameId}
      board3d={prefs.board3d}
      sound={prefs.sound}
    />
  );

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-3 px-2 py-2 sm:px-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-4 lg:py-6">
      {/* LEFT: board, players, clocks, status */}
      <section className="mx-auto flex w-full min-w-0 max-w-[min(100%,calc(100dvh-250px))] flex-col gap-1.5 sm:gap-2 lg:max-w-[min(100%,calc(100dvh-230px))]">
        {playerBar(top, "top")}
        <Board
          fen={fen}
          orientation={orientation}
          playerColor={you}
          interactive={interactive}
          lastMove={lastMove}
          view3d={prefs.board3d}
          onMove={(from, to, promo) => g.submitMove(from, to, promo)}
        />
        {playerBar(bottom, "bottom")}
        <MoveStrip moves={state.moves} pendingSan={g.pending?.san ?? null} className="lg:hidden" />
        <StatusLine state={state} you={you} fen={fen} pending={!!g.pending} retrying={!!g.pending?.retrying} />
        {seated && <VideoCallButton call={call} className="lg:hidden" />}
        <div className="lg:hidden">{controls}</div>
      </section>

      {/* RIGHT (below the board on phones): info, moves, controls */}
      <aside className="flex min-w-0 flex-col gap-3">
        {seated && <VideoCallButton call={call} className="max-lg:hidden" />}
        <InfoPanel state={state} conn={g.conn} you={you} className="max-lg:order-5" />
        {state.status === "waiting" && <WaitingPanel state={state} gameId={gameId} you={you} />}
        <GameOverPanel state={state} you={you} gameId={gameId} />
        <DrawOfferBanner state={state} you={you} busy={g.busyAction} onAction={g.doAction} />
        <MovesPanel state={state} pendingSan={g.pending?.san ?? null} className="max-lg:order-4" />
        <div className="max-lg:hidden">{controls}</div>
        <SharePanel gameId={gameId} you={you} status={state.status} className="max-lg:order-6" />
      </aside>
      <IncomingCallBanner call={call} name={opponentName} />
      <VideoCallWindow call={call} name={opponentName} />
    </div>
  );
}

// ---------------------------------------------------------------- feedback

/** Move sounds, phone vibration, "your move" tab title and keeping the screen awake. */
function useGameFeedback(state: PublicGameState | null, you: Color | null, pending: PendingMove | null, sound: boolean) {
  const shownPlies = state ? state.ply + (pending ? 1 : 0) : -1;
  const lastSan = pending?.san ?? state?.moves.at(-1)?.san ?? "";
  const turn = state?.turn ?? null;
  const hasPending = pending !== null;
  const prevPlies = useRef<number | null>(null);
  const prevStatus = useRef<string | null>(null);

  useEffect(() => {
    if (shownPlies < 0) return;
    const before = prevPlies.current;
    prevPlies.current = shownPlies;
    if (before === null || shownPlies <= before) return;
    if (sound) {
      playSound(lastSan.includes("#") ? "end" : lastSan.includes("+") ? "check" : lastSan.includes("x") ? "capture" : "move");
    }
    // The opponent just moved: buzz the phone.
    if (!hasPending && you && turn === you) vibrate(40);
  }, [shownPlies, lastSan, sound, hasPending, turn, you]);

  const status = state?.status ?? null;
  useEffect(() => {
    const before = prevStatus.current;
    prevStatus.current = status;
    if (before === "active" && (status === "finished" || status === "aborted")) {
      if (sound && !lastSan.includes("#")) playSound("end");
      vibrate(120);
    }
  }, [status, sound, lastSan]);

  const myTurn = status === "active" && turn === you && !hasPending;
  useEffect(() => {
    const original = "Партия · Шахматы вдвоём";
    document.title = myTurn ? "● Ваш ход · Шахматы вдвоём" : original;
    return () => {
      document.title = original;
    };
  }, [myTurn]);

  // Keep the phone screen on during a running game.
  useEffect(() => {
    if (status !== "active" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let disposed = false;
    const request = async () => {
      try {
        const l = await navigator.wakeLock.request("screen");
        if (disposed) void l.release();
        else lock = l;
      } catch {
        // not allowed (battery saver, unsupported) — ignore
      }
    };
    void request();
    const onVisible = () => document.visibilityState === "visible" && void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => {});
    };
  }, [status]);
}

// ---------------------------------------------------------------- players

function PlayerBar(props: {
  state: PublicGameState;
  color: Color;
  fen: string;
  isYou: boolean;
  online: boolean | null;
  pendingTurn: Color | null;
  serverNow: () => number;
  onFlag: () => void;
  position: "top" | "bottom";
}) {
  const { state, color, isYou, online } = props;
  const seat = color === "w" ? state.white : state.black;
  const clock = state.clock;
  const running =
    clock && state.status === "active" && clock.turnStartedAt !== null && state.turn === color ? clock.turnStartedAt : null;
  const toMove = state.status === "active" && (props.pendingTurn ?? state.turn) === color;

  return (
    <div
      className={cn(
        "flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-1 transition-colors",
        toMove && "bg-card/80",
      )}
      data-testid={`player-${props.position}`}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          className={cn(
            "size-4 shrink-0 rounded-[4px] border border-black/50 shadow-inner",
            color === "w" ? "bg-[#f3f1ec]" : "bg-[#1f1d1b]",
          )}
          title={color === "w" ? "Белые" : "Чёрные"}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-foreground" data-testid={`name-${color}`}>
              {seat.name ?? (seat.joined ? "Игрок" : "Ожидание игрока…")}
            </span>
            {isYou && <span className="text-xs text-muted-foreground">(вы)</span>}
            {!isYou && seat.joined && online !== null && (
              <span
                className={cn("size-2 shrink-0 rounded-full", online ? "bg-success" : "bg-muted-foreground/40")}
                title={online ? "В сети" : "Не в сети"}
              />
            )}
          </div>
          <CapturedPieces fen={props.fen} color={color} />
        </div>
      </div>
      {clock && (
        <Clock
          baseMs={color === "w" ? clock.whiteMs : clock.blackMs}
          runningSince={running}
          serverNow={props.serverNow}
          onFlag={props.onFlag}
          testId={`clock-${color}`}
        />
      )}
    </div>
  );
}

function StatusLine({ state, you, fen, pending, retrying }: { state: PublicGameState; you: Color; fen: string; pending: boolean; retrying: boolean }) {
  const inCheck = useMemo(() => {
    try {
      return new Chess(fen).inCheck();
    } catch {
      return false;
    }
  }, [fen]);
  let text: string;
  let tone = "text-muted-foreground";
  if (state.status === "waiting") text = "Ожидаем подключения соперника…";
  else if (state.status === "finished" || state.status === "aborted") {
    text = terminationText(state);
    tone = "text-foreground";
  } else if (retrying) {
    text = "Проблема со связью — ход отправится, как только соединение восстановится…";
    tone = "text-warning";
  } else if (pending) text = "Отправка хода…";
  else if (state.turn === you) {
    text = inCheck ? "Шах! Ваш ход" : "Ваш ход";
    tone = inCheck ? "text-red-300" : "text-success";
  } else text = inCheck ? "Шах! Ход соперника" : "Ход соперника…";
  return (
    <div className={cn("min-h-5 px-2 text-center text-sm font-medium", tone)} data-testid="status-line" aria-live="polite">
      {text}
    </div>
  );
}

// ---------------------------------------------------------------- panels

function Panel({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-xl border border-border/70 bg-card shadow-md shadow-black/20", className)}>{children}</div>;
}

const CONN: Record<ConnectionStatus, { label: string; cls: string; Icon: typeof Wifi }> = {
  live: { label: "Онлайн", cls: "text-success", Icon: Wifi },
  polling: { label: "Подключено", cls: "text-warning", Icon: Wifi },
  connecting: { label: "Подключение…", cls: "text-muted-foreground", Icon: Wifi },
  offline: { label: "Переподключение…", cls: "text-red-300", Icon: WifiOff },
};

function tcText(id: string) {
  const tc = getTimeControl(id);
  return tc.id === "unlimited" ? "Без лимита" : `${tc.label} · ${tc.category}`;
}

function InfoPanel({ state, conn, you, className }: { state: PublicGameState; conn: ConnectionStatus; you: Color; className?: string }) {
  const c = CONN[conn];
  const statusBadge =
    state.status === "active" ? (
      <Badge>Идёт игра</Badge>
    ) : state.status === "waiting" ? (
      <Badge variant="warning">Ожидание</Badge>
    ) : state.status === "aborted" ? (
      <Badge variant="outline">Прервана</Badge>
    ) : (
      <Badge variant="secondary">Завершена</Badge>
    );
  return (
    <Panel className={cn("flex items-center justify-between gap-3 px-4 py-3", className)}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
          {tcText(state.timeControl.id)} {statusBadge}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          Частная партия · Вы играете {colorName(you)} · Ход {state.moveNumber}
        </div>
      </div>
      <div className={cn("flex shrink-0 items-center gap-1.5 text-xs", c.cls)} data-testid="connection-status" title="Состояние соединения">
        <c.Icon className="size-3.5" /> {c.label}
      </div>
    </Panel>
  );
}

function WaitingPanel({ state, gameId, you }: { state: PublicGameState; gameId: string; you: Color }) {
  const link = useClientValue(() => inviteLink(window.location.origin, gameId), null);
  const opponentName = you === "w" ? state.black.name : state.white.name;
  if (state.previousGameId) {
    return (
      <Panel className="border-primary/40 p-4 text-sm">
        <div className="flex items-center gap-2 font-medium text-foreground">
          <Loader2 className="size-4 animate-spin text-success" /> Реванш предложен
        </div>
        <p className="mt-1 text-muted-foreground">Ждём, пока {opponentName ?? "соперник"} примет реванш на своём экране.</p>
      </Panel>
    );
  }
  async function share() {
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Сыграем в шахматы?", text: "Приглашаю тебя на партию в шахматы:", url: link });
        return;
      } catch {
        // cancelled — fall back to copying
      }
    }
    await copyText(link, "Ссылка-приглашение");
  }
  return (
    <Panel className="animate-fade-in-up border-primary/40 p-4">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <span className="size-2.5 rounded-full bg-success animate-pulse-ring" /> Пригласите друга
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Отправьте эту ссылку. Партия начнётся, как только друг откроет её и введёт имя.
      </p>
      {link ? (
        <div className="mt-3 flex gap-2">
          <input
            readOnly
            value={link}
            data-testid="invite-link"
            onFocus={(e) => e.currentTarget.select()}
            className="min-w-0 flex-1 rounded-md border border-input bg-black/25 px-3 py-2 font-mono text-xs text-foreground/90"
          />
          <Button onClick={() => void copyText(link, "Ссылка-приглашение")} data-testid="copy-invite">
            <Copy /> <span className="max-sm:hidden">Копировать</span>
          </Button>
          <Button variant="secondary" className="sm:hidden" onClick={() => void share()} aria-label="Поделиться">
            <Link2 />
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-warning">
          Ссылка-приглашение хранится только в браузере, где создана партия. Откройте партию в том браузере (или по своей
          личной ссылке), чтобы скопировать её.
        </p>
      )}
    </Panel>
  );
}

function GameOverPanel({ state, you, gameId }: { state: PublicGameState; you: Color; gameId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (state.status !== "finished" && state.status !== "aborted") return null;

  const won = state.result === (you === "w" ? "1-0" : "0-1");
  const draw = state.result === "1/2-1/2";
  const headline = state.status === "aborted" ? "Партия прервана" : draw ? "Ничья" : won ? "Вы победили!" : "Вы проиграли";
  const rematchMine = state.rematchGameId ? getSeat(state.rematchGameId) !== null : false;

  async function rematch() {
    setBusy(true);
    try {
      const seat = await api.rematch(gameId, credentialFor(gameId));
      if (seat.seatToken) saveSeat(seat.gameId, seat.seatToken, seat.color);
      router.push(`/game/${seat.gameId}`);
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Panel className="animate-fade-in-up overflow-hidden">
      <div
        className={cn(
          "px-4 py-4 text-center",
          won ? "bg-primary/25" : draw || state.status === "aborted" ? "bg-secondary" : "bg-destructive/15",
        )}
        data-testid="game-over"
      >
        <div className="text-2xl font-bold text-foreground">{headline}</div>
        <div className="mt-1 text-sm text-muted-foreground">{terminationText(state)}</div>
        {state.result && <div className="mt-1 font-mono text-lg text-foreground/90">{state.result.replace(/1\/2/g, "½")}</div>}
      </div>
      <div className="grid gap-2 p-3">
        {state.rematchGameId && !rematchMine ? (
          <Button onClick={() => void rematch()} disabled={busy} className="animate-pulse-ring" data-testid="accept-rematch">
            {busy ? <Loader2 className="animate-spin" /> : <Repeat2 />} Соперник предлагает реванш — принять
          </Button>
        ) : state.rematchGameId && rematchMine ? (
          <Button asChild variant="secondary">
            <Link href={`/game/${state.rematchGameId}`}>
              <Repeat2 /> Перейти к реваншу
            </Link>
          </Button>
        ) : (
          <Button onClick={() => void rematch()} disabled={busy} data-testid="rematch">
            {busy ? <Loader2 className="animate-spin" /> : <Repeat2 />} Реванш (цвета поменяются)
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button asChild variant="secondary">
            <Link href={`/game/${gameId}/analysis`}>
              <Microscope /> Разбор
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/#create">
              <Plus /> Новая партия
            </Link>
          </Button>
        </div>
      </div>
    </Panel>
  );
}

function DrawOfferBanner({
  state,
  you,
  busy,
  onAction,
}: {
  state: PublicGameState;
  you: Color;
  busy: string | null;
  onAction: (a: "accept_draw" | "decline_draw") => Promise<void>;
}) {
  if (state.status !== "active" || !state.drawOfferBy) return null;
  if (state.drawOfferBy === you) {
    return (
      <Panel className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
        <Handshake className="size-4 shrink-0 text-success" /> Предложение ничьей отправлено — ждём ответа соперника.
      </Panel>
    );
  }
  const name = (you === "w" ? state.black.name : state.white.name) ?? "Соперник";
  return (
    <Panel className="animate-fade-in-up border-success/50 p-4">
      <div className="flex items-center gap-2 font-medium text-foreground" data-testid="draw-offer">
        <Handshake className="size-4.5 text-success" /> {name} предлагает ничью
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button onClick={() => void onAction("accept_draw")} disabled={!!busy} data-testid="accept-draw">
          Принять
        </Button>
        <Button variant="secondary" onClick={() => void onAction("decline_draw")} disabled={!!busy} data-testid="decline-draw">
          <X /> Отклонить
        </Button>
      </div>
    </Panel>
  );
}

function MovesPanel({ state, pendingSan, className }: { state: PublicGameState; pendingSan: string | null; className?: string }) {
  // Collapsed on phones (the strip under the board shows recent moves); always open on desktop.
  const [open, setOpen] = useState(false);
  return (
    <Panel className={cn("flex min-h-0 flex-col", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex cursor-pointer items-center justify-between px-4 py-2.5 text-sm font-semibold text-foreground lg:cursor-default"
        aria-expanded={open}
      >
        <span>
          Ходы{" "}
          <span className="text-xs font-normal text-muted-foreground">{state.moves.length ? `(${state.moves.length})` : ""}</span>
        </span>
        <ChevronDown className={cn("size-4 transition-transform lg:hidden", open && "rotate-180")} />
      </button>
      <div className={cn("border-t border-border/60", !open && "hidden lg:block")}>
        <MoveList moves={state.moves} pendingSan={pendingSan} className="max-h-56 p-1.5 lg:max-h-[min(40vh,360px)]" />
      </div>
    </Panel>
  );
}

function ControlsPanel({
  state,
  you,
  busy,
  onAction,
  onFlip,
  gameId,
  board3d,
  sound,
}: {
  state: PublicGameState;
  you: Color;
  busy: string | null;
  onAction: (a: "resign" | "offer_draw" | "claim_draw" | "abort") => Promise<void>;
  onFlip: () => void;
  gameId: string;
  board3d: boolean;
  sound: boolean;
}) {
  const active = state.status === "active";
  const canAbort = state.status === "waiting" || (active && state.ply < 2);
  const offered = state.drawOfferBy === you;
  const done = state.status === "finished" || state.status === "aborted";

  function downloadPgn() {
    downloadText(pgnFilename(state.white.name, state.black.name, state.createdAt), state.pgn);
  }

  const tool = "h-auto flex-col gap-1 px-1 py-2 text-[11px] leading-none sm:text-xs";

  return (
    <Panel className="grid gap-2 p-2.5 sm:p-3">
      {active && (
        <div className="grid grid-cols-2 gap-2">
          <ConfirmButton
            title="Предложить ничью?"
            description="Соперник сможет принять или отклонить предложение."
            confirmLabel="Предложить ничью"
            disabled={!!busy || offered}
            onConfirm={() => onAction("offer_draw")}
            testId="offer-draw"
          >
            <Scale /> {offered ? "Предложено" : "Ничья"}
          </ConfirmButton>
          <ConfirmButton
            title="Сдаться?"
            description="Победа будет присуждена сопернику. Это действие нельзя отменить."
            confirmLabel="Сдаться"
            destructive
            disabled={!!busy}
            onConfirm={() => onAction("resign")}
            testId="resign"
          >
            <FlagTriangleRight /> Сдаться
          </ConfirmButton>
        </div>
      )}
      {active && state.claimableDraw && (
        <Button
          variant="outline"
          className="h-auto whitespace-normal py-2"
          onClick={() => void onAction("claim_draw")}
          disabled={!!busy}
          data-testid="claim-draw"
        >
          <Scale /> Потребовать ничью ({state.claimableDraw === "threefold_repetition" ? "троекратное повторение" : "правило 50 ходов"})
        </Button>
      )}
      {canAbort && (
        <ConfirmButton
          title="Прервать партию?"
          description="Партия будет отменена без результата."
          confirmLabel="Прервать"
          destructive
          variant="ghost"
          disabled={!!busy}
          onConfirm={() => onAction("abort")}
          testId="abort"
        >
          <X /> Прервать партию
        </ConfirmButton>
      )}
      <div className="grid grid-cols-5 gap-1.5">
        <Button variant="secondary" size="sm" className={tool} onClick={onFlip} title="Перевернуть доску" data-testid="flip">
          <RotateCcw /> Повернуть
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className={cn(tool, board3d && "bg-primary/30 text-foreground")}
          onClick={() => setPref("board3d", !board3d)}
          title={board3d ? "Плоская доска" : "Объёмная 3D-доска"}
          data-testid="toggle-3d"
        >
          {board3d ? <Square /> : <Box />} {board3d ? "2D" : "3D"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className={tool}
          onClick={() => setPref("sound", !sound)}
          title={sound ? "Выключить звук" : "Включить звук"}
        >
          {sound ? <Volume2 /> : <VolumeX />} Звук
        </Button>
        <Button variant="secondary" size="sm" className={tool} onClick={downloadPgn} title="Скачать PGN" disabled={state.ply === 0}>
          <Download /> PGN
        </Button>
        {done ? (
          <Button asChild variant="secondary" size="sm" className={tool} title="Разбор партии">
            <Link href={`/game/${gameId}/analysis`}>
              <Microscope /> Разбор
            </Link>
          </Button>
        ) : (
          <Button asChild variant="secondary" size="sm" className={tool} title="Новая партия">
            <Link href="/#create">
              <Plus /> Новая
            </Link>
          </Button>
        )}
      </div>
    </Panel>
  );
}

function SharePanel({ gameId, you, status, className }: { gameId: string; you: Color; status: string; className?: string }) {
  const invite = useClientValue(() => inviteLink(window.location.origin, gameId), null);
  const resume = useClientValue(() => resumeLink(window.location.origin, gameId), null);
  if (!resume && !invite) return null;
  return (
    <Panel className={cn("grid gap-2 p-3 text-sm", className)}>
      {invite && status === "waiting" && you === "w" && (
        <Button variant="outline" size="sm" onClick={() => void copyText(invite, "Ссылка-приглашение")}>
          <Link2 /> Копировать ссылку-приглашение
        </Button>
      )}
      {resume && (
        <>
          <Button variant="ghost" size="sm" onClick={() => void copyText(resume, "Личная ссылка")} data-testid="copy-resume">
            <ShieldCheck /> Копировать мою личную ссылку
          </Button>
          <p className="px-1 text-xs text-muted-foreground">
            Открывает эту партию от вашего имени на любом устройстве. Никому её не показывайте — с ней можно ходить за вас.
          </p>
        </>
      )}
    </Panel>
  );
}

function ConfirmButton(props: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  variant?: "secondary" | "ghost";
  disabled?: boolean;
  onConfirm: () => Promise<void>;
  children: React.ReactNode;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={props.variant ?? "secondary"} disabled={props.disabled} data-testid={props.testId}>
          {props.children}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Отмена</Button>
          </DialogClose>
          <Button
            variant={props.destructive ? "destructive" : "default"}
            data-testid={props.testId ? `${props.testId}-confirm` : undefined}
            onClick={() => {
              setOpen(false);
              void props.onConfirm();
            }}
          >
            {props.confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
