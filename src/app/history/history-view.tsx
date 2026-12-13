"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, GraduationCap, KeyRound, Loader2, Mail, Microscope, Play, Swords, Upload } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/client/api";
import { getProfileKey, setProfileKey, TOKEN_RE } from "@/lib/client/identity";
import { useClientValue } from "@/hooks/use-client-value";
import { copyText, downloadText, pgnFilename } from "@/lib/client/browser";
import { terminationText, winFor } from "@/lib/chess/rules";
import { getTimeControl } from "@/lib/chess/time-control";
import type { HistoryGame, HistoryResponse, OpponentStats } from "@/lib/game/types";
import { MiniBoard } from "@/components/chess/mini-board";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

function movesText(n: number) {
  const m10 = n % 10, m100 = n % 100;
  const word = m10 === 1 && m100 !== 11 ? "ход" : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "хода" : "ходов";
  return `${n} ${word}`;
}

function duration(g: HistoryGame) {
  if (!g.startedAt || !g.finishedAt) return "—";
  const s = Math.max(0, Math.round((Date.parse(g.finishedAt) - Date.parse(g.startedAt)) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h} ч ${m} мин` : m ? `${m} мин ${s % 60} с` : `${s} с`;
}

function outcome(g: HistoryGame) {
  if (g.status === "active") return <Badge>Идёт</Badge>;
  if (g.status === "waiting") return <Badge variant="warning">Ожидание</Badge>;
  if (g.status === "aborted") return <Badge variant="outline">Прервана</Badge>;
  if (g.result === "1/2-1/2") return <Badge variant="secondary">Ничья</Badge>;
  return g.result === winFor(g.you) ? <Badge>Победа</Badge> : <Badge variant="destructive">Поражение</Badge>;
}

export function HistoryView() {
  const [data, setData] = useState<HistoryResponse | null>(null);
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

  const empty: HistoryResponse = {
    games: [],
    stats: { total: 0, wins: 0, losses: 0, draws: 0, winRate: 0 },
    opponents: [],
    lessons: [],
    account: false,
  };
  const shown = key ? data : empty;

  function doImport() {
    const k = importKey.trim();
    if (!TOKEN_RE.test(k)) {
      toast.error("Ключ восстановления выглядит неверно.");
      return;
    }
    setProfileKey(k);
    setImportKey("");
    setData(null);
    toast.success("Ключ импортирован — загружаем ваши партии.");
    setReloadCount((n) => n + 1);
  }

  const stats = shown?.stats;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8">
      <h1 className="text-3xl font-bold tracking-tight text-foreground">Ваши партии</h1>
      <p className="mt-1 text-muted-foreground">
        {shown?.account
          ? "Сохраняются навсегда в вашем аккаунте и видны на всех устройствах, где вы вошли."
          : "Сохраняются навсегда и привязаны к этому браузеру."}
      </p>

      {shown && !shown.account && (
        <Card className="mt-5 flex flex-col gap-3 border-primary/40 p-4 sm:flex-row sm:items-center" data-testid="account-banner">
          <Mail className="size-5 shrink-0 text-success" />
          <p className="flex-1 text-sm text-muted-foreground">
            <b className="text-foreground">Войдите по почте</b>, чтобы история и статистика не потерялись и были на всех ваших
            устройствах. Все партии этого браузера привяжутся к аккаунту.
          </p>
          <Button asChild size="sm">
            <Link href="/account">Войти по почте</Link>
          </Button>
        </Card>
      )}

      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
        {[
          ["games", "Партии", stats?.total],
          ["wins", "Победы", stats?.wins],
          ["losses", "Поражения", stats?.losses],
          ["draws", "Ничьи", stats?.draws],
          ["win-rate", "Процент побед", stats ? `${stats.winRate}%` : undefined],
        ].map(([key, label, value]) => (
          <Card key={key as string} className="p-4">
            <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
            <div className="mt-1 text-2xl font-bold text-foreground" data-testid={`stat-${key}`}>
              {value ?? "—"}
            </div>
          </Card>
        ))}
      </div>

      {shown && shown.opponents.length > 0 && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <Swords className="size-5 text-success" /> Счёт с соперниками
          </h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {shown.opponents.map((o) => (
              <HeadToHead key={o.key} o={o} />
            ))}
          </div>
        </section>
      )}

      {shown && shown.lessons.length > 0 && (
        <section className="mt-8">
          <h2 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <GraduationCap className="size-5 text-success" /> Работа над ошибками
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Советы ИИ-тренера после ваших последних партий — чтобы не повторять ошибки.</p>
          <div className="mt-3 grid gap-3" data-testid="lessons">
            {shown.lessons.map((l) => (
              <Card key={l.gameId} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    Партия против {l.opponentName ?? "соперника"} · {new Date(l.createdAt).toLocaleDateString()}
                  </span>
                  <Link className="text-success hover:underline" href={`/game/${l.gameId}/analysis`}>
                    Открыть разбор →
                  </Link>
                </div>
                <ul className="mt-2 grid gap-1.5 text-sm text-foreground/90">
                  {l.lessons.map((t, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-success">•</span> {t}
                    </li>
                  ))}
                </ul>
              </Card>
            ))}
          </div>
        </section>
      )}

      <h2 className="mt-8 text-xl font-semibold text-foreground">Все партии</h2>
      <div className="mt-3 grid gap-3">
        {error && (
          <Card className="p-4 text-sm text-red-300">
            {error}{" "}
            <Button variant="link" onClick={() => load()}>
              Повторить
            </Button>
          </Card>
        )}
        {!shown && !error && (
          <div className="flex items-center gap-2 py-10 text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Загрузка истории…
          </div>
        )}
        {shown && shown.games.length === 0 && (
          <Card className="p-8 text-center">
            <p className="text-muted-foreground">В этом браузере пока нет партий.</p>
            <Button asChild className="mt-4">
              <Link href="/#create">Создать частную партию</Link>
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
                  <span className="font-semibold text-foreground">против {g.opponentName ?? "(соперника ещё нет)"}</span>
                  <span className="text-sm text-muted-foreground">за {g.you === "w" ? "белых" : "чёрных"}</span>
                </div>
                <div className="mt-1 text-sm text-muted-foreground">
                  {new Date(g.createdAt).toLocaleString()} · {tc.id === "unlimited" ? "Без лимита" : tc.label} ·{" "}
                  {movesText(Math.ceil(g.plies / 2))} · {duration(g)}
                </div>
                {g.termination && <div className="mt-0.5 text-xs text-muted-foreground">{terminationText(g)}</div>}
              </div>
              <div className="flex shrink-0 gap-2">
                {done ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link href={`/game/${g.id}/analysis`}>
                      <Microscope /> Разбор
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="sm">
                    <Link href={`/game/${g.id}`}>
                      <Play /> Продолжить
                    </Link>
                  </Button>
                )}
                {g.plies > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => downloadText(pgnFilename(g.you === "w" ? "ya" : g.opponentName, g.you === "b" ? "ya" : g.opponentName, g.createdAt), g.pgn)}
                    aria-label="Скачать PGN"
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
            <KeyRound className="size-4.5 text-success" /> Ключ восстановления
          </CardTitle>
          <CardDescription>
            Проще всего войти по почте. Без аккаунта история привязана к секретному ключу в этом браузере: скопируйте
            его, чтобы видеть партии на другом устройстве или после очистки браузера. Никому его не показывайте.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {key ? (
            <div className="flex flex-wrap gap-2">
              <code className="min-w-0 flex-1 truncate rounded-md bg-black/30 px-3 py-2 font-mono text-xs text-foreground/90">
                {showKey ? key : "•".repeat(43)}
              </code>
              <Button variant="secondary" size="sm" onClick={() => setShowKey((s) => !s)}>
                {showKey ? "Скрыть" : "Показать"}
              </Button>
              <Button size="sm" onClick={() => void copyText(key, "Ключ восстановления")}>
                Копировать
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">У этого браузера ещё нет ключа — он создаётся вместе с первой партией.</p>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              doImport();
            }}
          >
            <Input placeholder="Вставьте ключ восстановления с другого устройства" value={importKey} onChange={(e) => setImportKey(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!importKey.trim()}>
              <Upload /> Импорт
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function HeadToHead({ o }: { o: OpponentStats }) {
  const pct = (n: number) => `${(n / Math.max(1, o.games)) * 100}%`;
  const lead = o.wins > o.losses ? "Вы впереди" : o.wins < o.losses ? `${o.name} впереди` : "Пока поровну";
  return (
    <Card className="p-4" data-testid="head-to-head">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate font-semibold text-foreground">Вы — {o.name}</span>
        <span className="shrink-0 text-xs text-muted-foreground">{o.games} {gamesWord(o.games)}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-3">
        <span className="font-mono text-4xl font-bold tracking-tight text-foreground" data-testid="h2h-score">
          {o.wins}&nbsp;:&nbsp;{o.losses}
        </span>
        <span className="text-sm text-muted-foreground" data-testid="h2h-draws">
          ничьих: {o.draws}
        </span>
      </div>
      <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-black/30" aria-hidden>
        <div className="bg-success" style={{ width: pct(o.wins) }} />
        <div className="bg-muted-foreground/50" style={{ width: pct(o.draws) }} />
        <div className="bg-red-400/80" style={{ width: pct(o.losses) }} />
      </div>
      <div className="mt-2 flex justify-between text-xs text-muted-foreground">
        <span>Победы {o.wins} · Ничьи {o.draws} · Поражения {o.losses}</span>
        <span>{lead}</span>
      </div>
    </Card>
  );
}

function gamesWord(n: number) {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? "партия" : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? "партии" : "партий";
}
