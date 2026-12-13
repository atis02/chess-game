"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { toast } from "sonner";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { opposite, tryMove, type Color } from "@/lib/chess/rules";
import type { GameAction, PlayerGameView, PublicGameState } from "@/lib/game/types";
import { api, ApiError } from "@/lib/client/api";
import { credentialFor, newId } from "@/lib/client/identity";
import { getBrowserSupabase } from "@/lib/client/supabase";

export type ConnectionStatus = "connecting" | "live" | "polling" | "offline";

export interface PendingMove {
  fen: string;
  from: string;
  to: string;
  san: string;
  basePly: number;
  retrying: boolean;
}

const LIVE_POLL_MS = 20_000; // safety net even when Realtime is healthy
const FALLBACK_POLL_MS = 2_000; // when Realtime is unavailable
const MAX_SEND_ATTEMPTS = 10;

/**
 * Keeps a player's view of a game in sync with the authoritative server state.
 * PostgreSQL (via the API) is the source of truth; Supabase Realtime only
 * accelerates delivery. Every reconnect re-fetches the full state.
 */
export function useGame(gameId: string, enabled: boolean) {
  const [view, setView] = useState<PlayerGameView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [conn, setConn] = useState<ConnectionStatus>("connecting");
  const [opponentOnline, setOpponentOnline] = useState<boolean | null>(null);
  const [pending, setPending] = useState<PendingMove | null>(null);
  const [busyAction, setBusyAction] = useState<GameAction | null>(null);

  const viewRef = useRef<PlayerGameView | null>(null);
  const offsetRef = useRef(0); // serverNow - Date.now()
  const pendingRef = useRef<PendingMove | null>(null);
  const realtimeLive = useRef(false);
  const inflightRefresh = useRef<Promise<void> | null>(null);

  const applyState = useCallback((state: PublicGameState, opts: { force?: boolean; you?: Color; channel?: string } = {}) => {
    const cur = viewRef.current;
    if (!cur && !(opts.you && opts.channel)) return;
    if (cur && !opts.force && state.version <= cur.state.version) return;
    offsetRef.current = state.serverNow - Date.now();
    const next: PlayerGameView = {
      state,
      you: opts.you ?? cur!.you,
      channel: opts.channel ?? cur!.channel,
    };
    viewRef.current = next;
    setView(next);
    const p = pendingRef.current;
    if (p && state.ply > p.basePly) {
      pendingRef.current = null;
      setPending(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    if (!enabled) return;
    if (inflightRefresh.current) return inflightRefresh.current;
    const run = (async () => {
      try {
        const v = await api.getGame(gameId, credentialFor(gameId));
        applyState(v.state, { force: true, you: v.you, channel: v.channel });
        setError(null);
        if (!realtimeLive.current) setConn((c) => (c === "connecting" && getBrowserSupabase() ? c : "polling"));
      } catch (e) {
        const err = e as ApiError;
        if (err.isNetwork) {
          setConn("offline");
        } else {
          setError(err);
        }
      } finally {
        inflightRefresh.current = null;
      }
    })();
    inflightRefresh.current = run;
    return run;
  }, [enabled, gameId, applyState]);

  // Initial load.
  useEffect(() => {
    if (!enabled) return;
    void refresh();
  }, [enabled, refresh]);

  // Realtime subscription on the secret channel.
  const channelName = view?.channel;
  const you = view?.you;
  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!supabase || !channelName || !you) return;
    let channel: RealtimeChannel | null = supabase.channel(channelName, {
      config: { broadcast: { self: false }, presence: { key: you } },
    });
    let verifyTimer: ReturnType<typeof setTimeout> | undefined;

    channel
      .on("broadcast", { event: "state" }, ({ payload }) => {
        const state = payload as PublicGameState;
        if (!state || typeof state.version !== "number" || state.id !== gameId) return;
        applyState(state);
        // Broadcasts are a hint: confirm against the database shortly after.
        clearTimeout(verifyTimer);
        verifyTimer = setTimeout(() => void refresh(), 400);
      })
      .on("presence", { event: "sync" }, () => {
        if (!channel) return;
        const present = Object.keys(channel.presenceState());
        setOpponentOnline(present.includes(opposite(you)));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          realtimeLive.current = true;
          setConn("live");
          void channel?.track({ color: you, at: Date.now() });
          void refresh(); // close any gap while we were disconnected
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          realtimeLive.current = false;
          setConn("polling");
        } else if (status === "CLOSED") {
          realtimeLive.current = false;
        }
      });

    return () => {
      clearTimeout(verifyTimer);
      realtimeLive.current = false;
      const c = channel;
      channel = null;
      if (c) void supabase.removeChannel(c);
    };
  }, [channelName, you, gameId, applyState, refresh]);

  // Polling fallback + resync on focus / network recovery.
  useEffect(() => {
    if (!enabled) return;
    const tick = () => {
      if (document.visibilityState === "hidden" && realtimeLive.current) return;
      void refresh();
    };
    const id = setInterval(tick, conn === "live" ? LIVE_POLL_MS : FALLBACK_POLL_MS);
    const onOnline = () => void refresh();
    const onOffline = () => setConn("offline");
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, conn, refresh]);

  /** Optimistically play a move and deliver it reliably (retries reuse the same id). */
  const submitMove = useCallback(
    (from: string, to: string, promotion?: string): boolean => {
      const cur = viewRef.current;
      if (!cur || pendingRef.current) return false;
      const { state } = cur;
      if (state.status !== "active" || state.turn !== cur.you) return false;
      const chess = new Chess(state.fen);
      const m = tryMove(chess, { from, to, promotion });
      if (!m) return false;

      const p: PendingMove = { fen: chess.fen(), from, to, san: m.san, basePly: state.ply, retrying: false };
      pendingRef.current = p;
      setPending(p);
      const clientMoveId = newId();
      const body = { from, to, promotion: m.promotion, expectedPly: state.ply, clientMoveId };

      void (async () => {
        for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt++) {
          try {
            const res = await api.move(gameId, credentialFor(gameId), body);
            applyState(res.state, { force: true });
            pendingRef.current = null;
            setPending(null);
            return;
          } catch (e) {
            const err = e as ApiError;
            if (err.isNetwork || err.status === 429 || err.code === "conflict") {
              if (pendingRef.current !== p) return; // resolved by a broadcast meanwhile
              const retrying = { ...p, retrying: true };
              pendingRef.current = retrying;
              setPending(retrying);
              setConn("offline");
              await new Promise((r) => setTimeout(r, Math.min(8000, 500 * 2 ** (attempt - 1))));
              continue;
            }
            pendingRef.current = null;
            setPending(null);
            if (err.state) applyState(err.state, { force: true });
            else void refresh();
            if (err.code !== "stale_state") toast.error(err.message);
            return;
          }
        }
        pendingRef.current = null;
        setPending(null);
        toast.error("Your move could not be delivered. Please check your connection and play it again.");
        void refresh();
      })();
      return true;
    },
    [gameId, applyState, refresh],
  );

  const doAction = useCallback(
    async (action: GameAction) => {
      setBusyAction(action);
      try {
        const res = await api.action(gameId, credentialFor(gameId), action);
        applyState(res.state, { force: true });
      } catch (e) {
        const err = e as ApiError;
        if (err.state) applyState(err.state, { force: true });
        if (action !== "claim_timeout") toast.error(err.message);
      } finally {
        setBusyAction(null);
      }
    },
    [gameId, applyState],
  );

  const serverNow = useCallback(() => Date.now() + offsetRef.current, []);

  return { view, error, conn, opponentOnline, pending, busyAction, refresh, submitMove, doAction, serverNow };
}
