"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, KeyRound, Loader2, Microscope, Play, Upload } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/client/api";
import { getProfileKey, setProfileKey, TOKEN_RE } from "@/lib/client/identity";
import { useClientValue } from "@/hooks/use-client-value";
import { copyText, downloadText, pgnFilename } from "@/lib/client/browser";
import { terminationText, winFor } from "@/lib/chess/rules";
import { getTimeControl } from "@/lib/chess/time-control";
import type { HistoryGame, HistoryStats } from "@/lib/game/types";
import { MiniBoard } from "@/components/chess/mini-board";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

function duration(g: HistoryGame) {
  if (!g.startedAt || !g.finishedAt) return "—";
  const s = Math.max(0, Math.round((Date.parse(g.finishedAt) - Date.parse(g.startedAt)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${m}m` : m ? `${m}m ${s % 60}s` : `${s}s`;
}

function outcome(g: HistoryGame) {
  if (g.status === "active") return <Badge>In progress</Badge>;
  if (g.status === "waiting") return <Badge variant="warning">Waiting</Badge>;
  if (g.status === "aborted") return <Badge variant="outline">Aborted</Badge>;
  if (g.result === "1/2-1/2") return <Badge variant="secondary">Draw</Badge>;
  return g.result === winFor(g.you) ? <Badge>Win</Badge> : <Badge variant="destructive">Loss</Badge>;
}

export function HistoryView() {
  const [data, setData] = useState<{ games: HistoryGame[]; stats: HistoryStats } | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  // reloadCount forces a re-read of localStorage after an import.
  const key = useClientValue(() => (reloadCount >= 0 ? getProfileKey() : null), null);
  const [error, setError] = useState<string | null>(null);
  const [importKey, setImportKey] = useState("");
  const [showKey, setShowKey] = useState(false);

  const load = useCallback(() => {
    if (!key) return;
    api
      .history(key)
      .then((d) => {
        setError(null);
        setData(d);
      })
      .catch((e: ApiError) => setError(e.message));
  }, [key]);

  useEffect(() => {
    load();
  }, [load, reloadCount]);

  const empty = { games: [], stats: { total: 0, wins: 0, losses: 0, draws: 0, winRate: 0 } };
  const shown = key ? data : empty;

  function doImport() {
    const k = importKey.trim();
    if (!TOKEN_RE.test(k)) {
      toast.error("That recovery key doesn't look right.");
      return;
    }
    setProfileKey(k);
    setImportKey("");
    setData(null);
    toast.success("Recovery key imported — loading your games.");
    setReloadCount((n) => n + 1);
  }

  const stats = shown?.stats;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8">
      <h1 className="text-3xl font-bold tracking-tight text-foreground">Your games</h1>
      <p className="mt-1 text-muted-foreground">Saved permanently and linked to this browser&apos;s private identity.</p>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ["Games", stats?.total],
          ["Wins", stats?.wins],
          ["Losses", stats?.losses],
          ["Draws", stats?.draws],
          ["Win rate", stats ? `${stats.winRate}%` : undefined],
        ].map(([label, value]) => (
          <Card key={label as string} className="p-4">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-bold text-foreground" data-testid={`stat-${String(label).toLowerCase().replace(" ", "-")}`}>
              {value ?? "—"}
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-3">
        {error && (
          <Card className="p-4 text-sm text-red-300">
            {error}{" "}
            <Button variant="link" onClick={() => load()}>
              Retry
            </Button>
          </Card>
        )}
        {!shown && !error && (
          <div className="flex items-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading history…
          </div>
        )}
        {shown && shown.games.length === 0 && (
          <Card className="p-8 text-center">
            <p className="text-muted-foreground">No games yet in this browser.</p>
            <Button asChild className="mt-4">
              <Link href="/#create">Create a private game</Link>
            </Button>
          </Card>
        )}
        {shown?.games.map((g) => {
          const tc = getTimeControl(g.timeControlId);
          const done = g.status === "finished" || g.status === "aborted";
          return (
            <Card key={g.id} className="flex flex-col gap-4 p-3 sm:flex-row sm:items-center" data-testid="history-row">
              <MiniBoard fen={g.fen} flipped={g.you === "b"} className="w-24 shrink-0 self-center sm:w-20" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  {outcome(g)}
                  <span className="font-semibold text-foreground">vs {g.opponentName ?? "(no opponent yet)"}</span>
                  <span className="text-sm text-muted-foreground">as {g.you === "w" ? "White" : "Black"}</span>
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  {new Date(g.createdAt).toLocaleString()} · {tc.id === "unlimited" ? "Unlimited" : tc.label} ·{" "}
                  {Math.ceil(g.plies / 2)} moves · {duration(g)}
                </div>
                {g.termination && <div className="mt-0.5 text-xs text-muted-foreground">{terminationText(g)}</div>}
              </div>
              <div className="flex shrink-0 gap-2">
                {done ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link href={`/game/${g.id}/analysis`}>
                      <Microscope /> Review
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="sm">
                    <Link href={`/game/${g.id}`}>
                      <Play /> Return to game
                    </Link>
                  </Button>
                )}
                {g.plies > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => downloadText(pgnFilename(g.you === "w" ? "me" : g.opponentName, g.you === "b" ? "me" : g.opponentName, g.createdAt), g.pgn)}
                    aria-label="Download PGN"
                  >
                    <Download /> PGN
                  </Button>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="mt-10">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="size-4.5 text-success" /> Recovery key
          </CardTitle>
          <CardDescription>
            There are no accounts. Your history is linked to a secret key stored in this browser. Copy it to see your
            games and resume them on another device, or if you clear your browser data. Keep it private.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {key ? (
            <div className="flex flex-wrap gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-black/30 px-3 py-2 font-mono text-xs text-foreground/90">
                {showKey ? key : "•".repeat(43)}
              </code>
              <Button variant="secondary" size="sm" onClick={() => setShowKey((s) => !s)}>
                {showKey ? "Hide" : "Show"}
              </Button>
              <Button size="sm" onClick={() => void copyText(key, "Recovery key")}>
                Copy
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">This browser has no identity yet — it is created with your first game.</p>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              doImport();
            }}
          >
            <Input placeholder="Paste a recovery key from another device" value={importKey} onChange={(e) => setImportKey(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!importKey.trim()}>
              <Upload /> Import
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
