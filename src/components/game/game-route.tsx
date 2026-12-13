"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Loader2, Swords } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/client/api";
import {
  consumeResumeFragment,
  credentialFor,
  getProfileKey,
  getSavedName,
  saveName,
  saveSeat,
  setProfileKey,
} from "@/lib/client/identity";
import type { InvitePreview } from "@/lib/game/types";
import { getTimeControl } from "@/lib/chess/time-control";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ErrorScreen, FullPageSpinner } from "./states";
import { GameView } from "./game-view";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Phase = "init" | "join" | "play" | "no-access" | "invalid";

export function GameRoute() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const router = useRouter();
  const invite = search.get("invite");
  const [phase, setPhase] = useState<Phase>("init");

  useEffect(() => {
    let next: Phase;
    if (!UUID_RE.test(id)) next = "invalid";
    else {
      consumeResumeFragment(id);
      next = credentialFor(id) ? "play" : invite ? "join" : "no-access";
    }
    // The phase depends on localStorage and the URL fragment, which only exist after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPhase(next);
  }, [id, invite]);

  if (phase === "init") return <FullPageSpinner label="Загрузка партии…" />;
  if (phase === "invalid") {
    return <ErrorScreen title="Партия не найдена" message="Эта ссылка не ведёт на партию. Проверьте, что скопировали её полностью." />;
  }
  if (phase === "no-access") {
    return (
      <ErrorScreen
        title="Частная партия"
        message="Этот браузер не участвует в партии. Откройте полученную ссылку-приглашение или свою личную ссылку, если партию создали вы."
      />
    );
  }
  if (phase === "join" && invite) {
    return (
      <JoinScreen
        gameId={id}
        inviteToken={invite}
        onJoined={() => {
          router.replace(`/game/${id}`);
          setPhase("play");
        }}
      />
    );
  }
  return (
    <GameView
      gameId={id}
      onForbidden={() => setPhase(invite ? "join" : "no-access")}
    />
  );
}

function JoinScreen({ gameId, inviteToken, onJoined }: { gameId: string; inviteToken: string; onJoined: () => void }) {
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  // Only rendered on the client (after the mount effect above), so localStorage is available.
  const [name, setName] = useState(getSavedName);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    api
      .previewInvite(gameId, inviteToken)
      .then(setPreview)
      .catch((e: ApiError) => setError(e));
  }, [gameId, inviteToken]);

  async function join() {
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Пожалуйста, введите имя.");
      return;
    }
    setJoining(true);
    try {
      const grant = await api.joinGame(gameId, inviteToken, trimmed, getProfileKey());
      if (grant.profileKey) setProfileKey(grant.profileKey);
      if (grant.seatToken) saveSeat(gameId, grant.seatToken, grant.color);
      saveName(trimmed);
      onJoined();
    } catch (e) {
      const err = e as ApiError;
      toast.error(err.message);
      if (err.code === "room_full" || err.code === "game_over") setError(err);
      setJoining(false);
    }
  }

  if (error) {
    const title =
      error.code === "room_full" ? "Партия заполнена" : error.code === "game_over" ? "Партия уже завершена" : "Приглашение недействительно";
    return (
      <ErrorScreen
        title={title}
        message={
          error.code === "room_full"
            ? "Оба места уже заняты. Если вы один из игроков, откройте свою личную ссылку."
            : error.isNetwork
              ? error.message
              : error.message
        }
      >
        {error.isNetwork && <Button onClick={() => location.reload()}>Попробовать снова</Button>}
      </ErrorScreen>
    );
  }
  if (!preview) return <FullPageSpinner label="Проверяем приглашение…" />;

  if (!preview.seatAvailable) {
    return (
      <ErrorScreen
        title={preview.status === "finished" || preview.status === "aborted" ? "Партия уже завершена" : "Партия заполнена"}
        message="Это приглашение уже использовано. Если вы один из игроков, откройте свою личную ссылку."
      />
    );
  }

  const tc = getTimeControl(preview.timeControl.id);
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 items-center px-4 py-12">
      <Card className="w-full animate-fade-in-up border-primary/30">
        <CardHeader>
          <div className="mb-2 grid size-12 place-items-center rounded-xl bg-primary/15 text-success">
            <Swords className="size-6" />
          </div>
          <CardTitle className="text-xl">
            {preview.hostName ?? "Друг"} приглашает вас сыграть
          </CardTitle>
          <CardDescription>
            Вы играете <b className="text-foreground">{preview.hostColor === "w" ? "чёрными" : "белыми"}</b> ·{" "}
            {tc.id === "unlimited" ? "без часов" : `${tc.label} · ${tc.category}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="join-name">Ваше имя</Label>
            <Input
              id="join-name"
              autoFocus
              maxLength={24}
              placeholder="например, Миша"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void join()}
            />
          </div>
          <Button size="lg" onClick={() => void join()} disabled={joining} data-testid="join-game">
            {joining && <Loader2 className="animate-spin" />} Присоединиться
          </Button>
          <p className="text-xs text-muted-foreground">
            Аккаунт не нужен. Ваше место сохранится в этом браузере — можно вернуться позже.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
