"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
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
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Chess } from "chess.js";
import { opposite, terminationText, type Color } from "@/lib/chess/rules";
import { getTimeControl } from "@/lib/chess/time-control";
import { useGame, type ConnectionStatus } from "@/hooks/use-game";
import { useClientValue } from "@/hooks/use-client-value";
import { api } from "@/lib/client/api";
import { credentialFor, getSeat, inviteLink, resumeLink, saveSeat } from "@/lib/client/identity";
import { copyText, downloadText, pgnFilename } from "@/lib/client/browser";
import type { PublicGameState } from "@/lib/game/types";
import { Board } from "@/components/chess/board";
import { Clock } from "@/components/chess/clock";
import { CapturedPieces } from "@/components/chess/captured";
import { MoveList } from "@/components/chess/move-list";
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

export function GameView({ gameId, onForbidden }: { gameId: string; onForbidden: () => void }) {
  const g = useGame(gameId, true);
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    if (g.error?.status === 403) onForbidden();
  }, [g.error, onForbidden]);

  if (g.error && g.error.status !== 403) {
    return (
      <ErrorScreen
        title={g.error.status === 404 ? "Game not found" : "Something went wrong"}
        message={g.error.message}
      >
        <Button onClick={() => void g.refresh()}>Try again</Button>
      </ErrorScreen>
    );
  }
  if (!g.view) {
    return <FullPageSpinner label={g.conn === "offline" ? "Can't reach the server — retrying…" : "Loading game…"} />;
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

  return (
    <div className="mx-auto grid w-full max-w-7xl gap-4 px-2 py-3 sm:px-4 lg:grid-cols-[minmax(0,1fr)_360px] lg:py-6">
      {/* LEFT: board, players, clocks, status */}
      <section className="mx-auto flex w-full max-w-[min(100%,calc(100dvh-210px))] flex-col gap-2 lg:max-w-[min(100%,calc(100dvh-230px))]">
        {playerBar(top, "top")}
        <Board
          fen={fen}
          orientation={orientation}
          playerColor={you}
          interactive={interactive}
          lastMove={lastMove}
          onMove={(from, to, promo) => g.submitMove(from, to, promo)}
        />
        {playerBar(bottom, "bottom")}
        <StatusLine state={state} you={you} fen={fen} pending={!!g.pending} retrying={!!g.pending?.retrying} />
      </section>

      {/* RIGHT: info, moves, controls */}
      <aside className="flex min-w-0 flex-col gap-3">
        <InfoPanel state={state} conn={g.conn} gameId={gameId} you={you} />
        {state.status === "waiting" && <WaitingPanel state={state} gameId={gameId} you={you} />}
        <GameOverPanel state={state} you={you} gameId={gameId} />
        <DrawOfferBanner state={state} you={you} busy={g.busyAction} onAction={g.doAction} />
        <MovesPanel state={state} pendingSan={g.pending?.san ?? null} />
        <ControlsPanel
          state={state}
          you={you}
          busy={g.busyAction}
          onAction={g.doAction}
          onFlip={() => setFlipped((f) => !f)}
          gameId={gameId}
        />
        <SharePanel gameId={gameId} you={you} status={state.status} />
      </aside>
    </div>
  );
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
        "flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-colors",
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
          title={color === "w" ? "White" : "Black"}
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-semibold text-foreground" data-testid={`name-${color}`}>
              {seat.name ?? (seat.joined ? "Player" : "Waiting for player…")}
            </span>
            {isYou && <span className="text-xs text-muted-foreground">(you)</span>}
            {!isYou && seat.joined && online !== null && (
              <span
                className={cn("size-2 rounded-full", online ? "bg-success" : "bg-muted-foreground/40")}
                title={online ? "Online" : "Offline"}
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
  if (state.status === "waiting") text = "Waiting for your opponent to join…";
  else if (state.status === "finished" || state.status === "aborted") {
    text = terminationText(state);
    tone = "text-foreground";
  } else if (retrying) {
    text = "Connection problem — your move will be sent as soon as you're back online…";
    tone = "text-warning";
  } else if (pending) text = "Sending move…";
  else if (state.turn === you) {
    text = inCheck ? "Check! Your move" : "Your move";
    tone = inCheck ? "text-red-300" : "text-success";
  } else text = inCheck ? "Check! Opponent to move" : "Waiting for opponent's move…";
  return (
    <div className={cn("px-2 text-center text-sm font-medium", tone)} data-testid="status-line" aria-live="polite">
      {text}
    </div>
  );
}

// ---------------------------------------------------------------- panels

function Panel({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn("rounded-xl border border-border/70 bg-card shadow-md shadow-black/20", className)}>{children}</div>;
}

const CONN: Record<ConnectionStatus, { label: string; cls: string; Icon: typeof Wifi }> = {
  live: { label: "Live", cls: "text-success", Icon: Wifi },
  polling: { label: "Connected (polling)", cls: "text-warning", Icon: Wifi },
  connecting: { label: "Connecting…", cls: "text-muted-foreground", Icon: Wifi },
  offline: { label: "Reconnecting…", cls: "text-red-300", Icon: WifiOff },
};

function InfoPanel({ state, conn, you }: { state: PublicGameState; conn: ConnectionStatus; gameId: string; you: Color }) {
  const tc = getTimeControl(state.timeControl.id);
  const c = CONN[conn];
  const statusBadge =
    state.status === "active" ? (
      <Badge>Playing</Badge>
    ) : state.status === "waiting" ? (
      <Badge variant="warning">Waiting</Badge>
    ) : state.status === "aborted" ? (
      <Badge variant="outline">Aborted</Badge>
    ) : (
      <Badge variant="secondary">Finished</Badge>
    );
  return (
    <Panel className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          {tc.id === "unlimited" ? "Unlimited" : `${tc.label} · ${tc.category}`} {statusBadge}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          Private game · You play {you === "w" ? "White" : "Black"} · Move {state.moveNumber}
        </div>
      </div>
      <div className={cn("flex shrink-0 items-center gap-1.5 text-xs", c.cls)} data-testid="connection-status" title="Connection status">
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
          <Loader2 className="size-4 animate-spin text-success" /> Rematch offered
        </div>
        <p className="mt-1 text-muted-foreground">
          Waiting for {opponentName ?? "your opponent"} to accept the rematch on their screen.
        </p>
      </Panel>
    );
  }
  return (
    <Panel className="border-primary/40 p-4 animate-fade-in-up">
      <div className="flex items-center gap-2 font-semibold text-foreground">
        <span className="size-2.5 rounded-full bg-success animate-pulse-ring" /> Invite your friend
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Send this link. The game starts as soon as they open it and enter their name.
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
          <Button onClick={() => void copyText(link, "Invitation link")} data-testid="copy-invite">
            <Copy /> Copy
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-warning">
          The invitation link is stored only in the browser that created the game. Open this game from that browser
          (or your private resume link) to copy it.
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
  const headline = state.status === "aborted" ? "Game aborted" : draw ? "Draw" : won ? "You won!" : "You lost";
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
    <Panel className="overflow-hidden animate-fade-in-up" >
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
            {busy ? <Loader2 className="animate-spin" /> : <Repeat2 />} Opponent wants a rematch — accept
          </Button>
        ) : state.rematchGameId && rematchMine ? (
          <Button asChild variant="secondary">
            <Link href={`/game/${state.rematchGameId}`}>
              <Repeat2 /> Go to rematch
            </Link>
          </Button>
        ) : (
          <Button onClick={() => void rematch()} disabled={busy} data-testid="rematch">
            {busy ? <Loader2 className="animate-spin" /> : <Repeat2 />} Rematch (new game, colours swapped)
          </Button>
        )}
        <div className="grid grid-cols-2 gap-2">
          <Button asChild variant="secondary">
            <Link href={`/game/${gameId}/analysis`}>
              <Microscope /> Review
            </Link>
          </Button>
          <Button asChild variant="secondary">
            <Link href="/#create">
              <Plus /> New game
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
        <Handshake className="size-4 text-success" /> Draw offer sent — waiting for your opponent.
      </Panel>
    );
  }
  const name = (you === "w" ? state.black.name : state.white.name) ?? "Your opponent";
  return (
    <Panel className="border-success/50 p-4 animate-fade-in-up" >
      <div className="flex items-center gap-2 font-medium text-foreground" data-testid="draw-offer">
        <Handshake className="size-4.5 text-success" /> {name} offers a draw
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button onClick={() => void onAction("accept_draw")} disabled={!!busy} data-testid="accept-draw">
          Accept
        </Button>
        <Button variant="secondary" onClick={() => void onAction("decline_draw")} disabled={!!busy} data-testid="decline-draw">
          <X /> Decline
        </Button>
      </div>
    </Panel>
  );
}

function MovesPanel({ state, pendingSan }: { state: PublicGameState; pendingSan: string | null }) {
  const [open, setOpen] = useState(true);
  return (
    <Panel className="flex min-h-0 flex-col">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex items-center justify-between px-4 py-2.5 text-sm font-semibold text-foreground lg:cursor-default"
        aria-expanded={open}
      >
        Moves <span className="text-xs font-normal text-muted-foreground">{state.moves.length ? `${state.moves.length} plies` : ""}</span>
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
}: {
  state: PublicGameState;
  you: Color;
  busy: string | null;
  onAction: (a: "resign" | "offer_draw" | "claim_draw" | "abort") => Promise<void>;
  onFlip: () => void;
  gameId: string;
}) {
  const active = state.status === "active";
  const canAbort = state.status === "waiting" || (active && state.ply < 2);
  const offered = state.drawOfferBy === you;

  function downloadPgn() {
    downloadText(pgnFilename(state.white.name, state.black.name, state.createdAt), state.pgn);
  }

  return (
    <Panel className="grid gap-2 p-3">
      {active && (
        <div className="grid grid-cols-2 gap-2">
          <ConfirmButton
            title="Offer a draw?"
            description="Your opponent can accept or decline. Making a move does not cancel your offer."
            confirmLabel="Offer draw"
            disabled={!!busy || offered}
            onConfirm={() => onAction("offer_draw")}
            testId="offer-draw"
          >
            <Scale /> {offered ? "Offered" : "Offer draw"}
          </ConfirmButton>
          <ConfirmButton
            title="Resign this game?"
            description="Your opponent will be awarded the win. This cannot be undone."
            confirmLabel="Resign"
            destructive
            disabled={!!busy}
            onConfirm={() => onAction("resign")}
            testId="resign"
          >
            <FlagTriangleRight /> Resign
          </ConfirmButton>
        </div>
      )}
      {active && state.claimableDraw && (
        <Button variant="outline" onClick={() => void onAction("claim_draw")} disabled={!!busy} data-testid="claim-draw">
          <Scale /> Claim draw ({state.claimableDraw === "threefold_repetition" ? "threefold repetition" : "50-move rule"})
        </Button>
      )}
      {canAbort && (
        <ConfirmButton
          title="Abort this game?"
          description="The game will be cancelled without a result."
          confirmLabel="Abort game"
          destructive
          variant="ghost"
          disabled={!!busy}
          onConfirm={() => onAction("abort")}
          testId="abort"
        >
          <X /> Abort game
        </ConfirmButton>
      )}
      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" size="sm" onClick={onFlip} title="Flip board" data-testid="flip">
          <RotateCcw /> Flip
        </Button>
        <Button variant="secondary" size="sm" onClick={downloadPgn} title="Download PGN" disabled={state.ply === 0}>
          <Download /> PGN
        </Button>
        {state.status === "finished" || state.status === "aborted" ? (
          <Button asChild variant="secondary" size="sm" title="Review">
            <Link href={`/game/${gameId}/analysis`}>
              <Microscope /> Review
            </Link>
          </Button>
        ) : (
          <Button asChild variant="secondary" size="sm" title="New game">
            <Link href="/#create">
              <Plus /> New
            </Link>
          </Button>
        )}
      </div>
    </Panel>
  );
}

function SharePanel({ gameId, you, status }: { gameId: string; you: Color; status: string }) {
  const links = {
    invite: useClientValue(() => inviteLink(window.location.origin, gameId), null),
    resume: useClientValue(() => resumeLink(window.location.origin, gameId), null),
  };
  if (!links.resume && !links.invite) return null;
  return (
    <Panel className="grid gap-2 p-3 text-sm">
      {links.invite && status === "waiting" && you === "w" && (
        <Button variant="outline" size="sm" onClick={() => void copyText(links.invite!, "Invitation link")}>
          <Link2 /> Copy invitation link
        </Button>
      )}
      {links.resume && (
        <>
          <Button variant="ghost" size="sm" onClick={() => void copyText(links.resume!, "Private resume link")} data-testid="copy-resume">
            <ShieldCheck /> Copy my private resume link
          </Button>
          <p className="px-1 text-xs text-muted-foreground">
            Opens this game as you on any device. Keep it to yourself — anyone with it can play your moves.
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
            <Button variant="secondary">Cancel</Button>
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
