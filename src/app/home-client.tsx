"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Loader2, LogIn, Swords } from "lucide-react";
import { toast } from "sonner";
import { TIME_CONTROLS, type TimeControlId } from "@/lib/chess/time-control";
import { api } from "@/lib/client/api";
import {
  getProfileKey,
  getSavedName,
  getSeats,
  saveInvite,
  saveName,
  saveSeat,
  setProfileKey,
  type SeatRecord,
} from "@/lib/client/identity";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

const noopSubscribe = () => () => {};

export function HomeClient() {
  const router = useRouter();
  const [typedName, setName] = useState<string | null>(null);
  const [tc, setTc] = useState<TimeControlId>("10+0");
  const [creating, setCreating] = useState(false);
  const [joinLink, setJoinLink] = useState("");

  // Values from localStorage, read only on the client.
  const savedName = useSyncExternalStore(noopSubscribe, getSavedName, () => "");
  const recent = useSyncExternalStore(
    noopSubscribe,
    () => JSON.stringify(getSeats()),
    () => "{}",
  );
  const recentGames = (Object.entries(JSON.parse(recent)) as [string, SeatRecord][])
    .sort((a, b) => b[1].savedAt - a[1].savedAt)
    .slice(0, 4);

  const name = typedName ?? savedName;

  async function create() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Сначала введите своё имя.");
      return;
    }
    setCreating(true);
    try {
      const g = await api.createGame(trimmed, tc, getProfileKey());
      setProfileKey(g.profileKey);
      saveSeat(g.gameId, g.seatToken, g.color);
      saveInvite(g.gameId, g.inviteToken);
      saveName(trimmed);
      router.push(`/game/${g.gameId}`);
    } catch (e) {
      toast.error((e as Error).message);
      setCreating(false);
    }
  }

  function join() {
    const raw = joinLink.trim();
    try {
      const url = new URL(raw, window.location.origin);
      const m = url.pathname.match(/\/game\/([0-9a-f-]{36})/i);
      if (!m) throw new Error();
      router.push(`/game/${m[1]}${url.search}${url.hash}`);
    } catch {
      toast.error("Это не похоже на ссылку на партию. Вставьте полную ссылку-приглашение.");
    }
  }

  return (
    <div className="grid gap-5 animate-fade-in-up [animation-delay:80ms]" id="create">
      <Card className="border-primary/30">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Swords className="size-5 text-success" /> Создать частную партию
          </CardTitle>
          <CardDescription>Вы играете белыми. Друг присоединится по ссылке, которую вы получите.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <div className="grid gap-2">
            <Label htmlFor="name">Ваше имя</Label>
            <Input
              id="name"
              placeholder="например, Алексей"
              maxLength={24}
              value={name}
              autoComplete="nickname"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void create()}
            />
          </div>
          <div className="grid gap-2">
            <Label>Контроль времени</Label>
            <div className="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Контроль времени">
              {TIME_CONTROLS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="radio"
                  aria-checked={tc === t.id}
                  data-testid={`tc-${t.id}`}
                  onClick={() => setTc(t.id)}
                  className={cn(
                    "flex cursor-pointer flex-col items-center rounded-lg border px-1 py-2.5 transition-all",
                    t.id === "unlimited" && "col-span-4 sm:col-span-1",
                    tc === t.id
                      ? "border-success bg-primary/20 text-foreground shadow-[0_0_0_1px_var(--success)]"
                      : "border-border bg-black/15 text-foreground/80 hover:border-foreground/30 hover:bg-accent",
                  )}
                >
                  <span className="text-base font-semibold">{t.id === "unlimited" ? "∞" : t.label}</span>
                  <span className="text-[11px] text-muted-foreground">{t.category}</span>
                </button>
              ))}
            </div>
          </div>
          <Button size="lg" onClick={() => void create()} disabled={creating} data-testid="create-game">
            {creating ? <Loader2 className="animate-spin" /> : <Swords />}
            Создать партию
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <LogIn className="size-4.5 text-success" /> Присоединиться к партии
          </CardTitle>
          <CardDescription>Получили приглашение? Вставьте ссылку сюда или просто откройте её.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              join();
            }}
          >
            <Input placeholder="https://…/game/…?invite=…" value={joinLink} onChange={(e) => setJoinLink(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!joinLink.trim()}>
              Войти <ArrowRight />
            </Button>
          </form>
        </CardContent>
      </Card>

      {recentGames.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Вернуться к партии</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1.5">
            {recentGames.map(([id, seat]) => (
              <Link
                key={id}
                href={`/game/${id}`}
                className="flex items-center justify-between rounded-md bg-black/15 px-3 py-2 text-sm hover:bg-accent"
              >
                <span className="flex items-center gap-2">
                  <span className={cn("size-3 rounded-sm border border-black/40", seat.color === "w" ? "bg-[#f0eee9]" : "bg-[#222]")} />
                  Играю {seat.color === "w" ? "белыми" : "чёрными"}
                  <span className="text-muted-foreground">· {new Date(seat.savedAt).toLocaleDateString()}</span>
                </span>
                <ArrowRight className="size-4 text-muted-foreground" />
              </Link>
            ))}
            <Link href="/history" className="mt-1 text-xs text-success hover:underline">
              Вся история →
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
