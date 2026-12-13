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

  if (phase === "init") return <FullPageSpinner label="Loading game…" />;
  if (phase === "invalid") {
    return <ErrorScreen title="Game not found" message="This link is not a valid game link. Check that you copied it completely." />;
  }
  if (phase === "no-access") {
    return (
      <ErrorScreen
        title="Private game"
        message="This browser isn't seated in this game. Open the invitation link you received, or your private resume link if you created it."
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
      toast.error("Please enter your name.");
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
      error.code === "room_full" ? "This game is full" : error.code === "game_over" ? "Game already finished" : "Invitation not valid";
    return (
      <ErrorScreen
        title={title}
        message={
          error.code === "room_full"
            ? "Both seats are already taken. If you are one of the players, open your private resume link instead."
            : error.isNetwork
              ? error.message
              : error.message
        }
      >
        {error.isNetwork && <Button onClick={() => location.reload()}>Try again</Button>}
      </ErrorScreen>
    );
  }
  if (!preview) return <FullPageSpinner label="Checking invitation…" />;

  if (!preview.seatAvailable) {
    return (
      <ErrorScreen
        title={preview.status === "finished" || preview.status === "aborted" ? "Game already finished" : "This game is full"}
        message="This invitation has already been used. If you are one of the players, open your private resume link instead."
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
            {preview.hostName ?? "Your friend"} invites you to play
          </CardTitle>
          <CardDescription>
            You&apos;ll play <b className="text-foreground">{preview.hostColor === "w" ? "Black" : "White"}</b> ·{" "}
            {tc.id === "unlimited" ? "No clock" : `${tc.label} ${tc.category}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="join-name">Your name</Label>
            <Input
              id="join-name"
              autoFocus
              maxLength={24}
              placeholder="e.g. Misha"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void join()}
            />
          </div>
          <Button size="lg" onClick={() => void join()} disabled={joining} data-testid="join-game">
            {joining && <Loader2 className="animate-spin" />} Join game
          </Button>
          <p className="text-xs text-muted-foreground">
            No account needed. Your seat is saved in this browser so you can come back later.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
