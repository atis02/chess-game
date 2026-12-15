"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Maximize2, Mic, MicOff, Minimize2, PhoneOff, Video, VideoOff } from "lucide-react";
import type { VideoCall } from "@/hooks/use-video-call";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Button that starts the call (or joins the opponent's). */
export function VideoCallButton({ call, className }: { call: VideoCall; className?: string }) {
  if (!call.supported || call.status !== "idle") return null;
  return (
    <div className={cn("grid gap-1", className)}>
      <Button
        variant={call.incoming ? "default" : "secondary"}
        className={cn("w-full", call.incoming && "animate-pulse")}
        onClick={() => void call.start()}
        data-testid="video-call-start"
      >
        <Video /> {call.incoming ? "Соперник на видеосвязи — присоединиться" : "Видеосвязь с соперником"}
      </Button>
      {call.error && <p className="text-xs text-destructive">{call.error}</p>}
    </div>
  );
}

/** Banner shown when the opponent turned the camera on and waits for us. */
export function IncomingCallBanner({ call, name }: { call: VideoCall; name: string }) {
  if (!call.incoming) return null;
  return (
    <div className="fixed inset-x-2 top-2 z-50 mx-auto flex max-w-md items-center gap-3 rounded-xl border border-success/40 bg-card/95 p-3 shadow-2xl backdrop-blur">
      <Video className="size-5 shrink-0 text-success" />
      <p className="flex-1 text-sm">
        <b>{name}</b> зовёт на видеосвязь
      </p>
      <Button size="sm" onClick={() => void call.start()}>
        Ответить
      </Button>
      <Button size="sm" variant="ghost" onClick={call.dismissIncoming}>
        Позже
      </Button>
    </div>
  );
}

function StreamVideo({ stream, muted, mirror, className }: { stream: MediaStream | null; muted?: boolean; mirror?: boolean; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted={muted} className={cn("bg-black object-cover", mirror && "-scale-x-100", className)} />;
}

/** Floating, draggable window with both cameras. */
export function VideoCallWindow({ call, name }: { call: VideoCall; name: string }) {
  const [small, setSmall] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);

  // Keep the window on screen when the phone rotates.
  useEffect(() => {
    const fit = () => setPos((p) => (p ? clamp(p, box.current) : p));
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  if (call.status === "idle" || call.status === "unavailable") return null;

  const hasRemoteVideo = !!call.remote?.getVideoTracks().length;
  const label =
    call.status === "connected"
      ? name
      : call.status === "waiting"
        ? `Ждём, пока ${name} включит камеру…`
        : call.status === "starting"
          ? "Включаем камеру…"
          : "Соединяемся…";

  function onPointerDown(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest("button")) return;
    const r = box.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    d.moved = true;
    setPos(clamp({ x: e.clientX - d.dx, y: e.clientY - d.dy }, box.current));
  }
  function onPointerUp() {
    drag.current = null;
  }

  return (
    <div
      ref={box}
      data-testid="video-call"
      className="fixed z-40 touch-none select-none overflow-hidden rounded-xl border border-border/70 bg-black shadow-2xl"
      style={pos ? { left: pos.x, top: pos.y } : { right: 12, bottom: 12 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <div className={cn("relative", small ? "h-24 w-20 sm:h-28 sm:w-36" : "h-44 w-32 sm:h-48 sm:w-64")}>
        {/* Opponent (with sound). */}
        <StreamVideo stream={call.remote} className="absolute inset-0 size-full" />
        {(!hasRemoteVideo || call.status !== "connected") && (
          <div className="absolute inset-0 grid place-items-center p-2 text-center text-[11px] leading-tight text-white/80">
            {call.status !== "connected" ? (
              <span className="grid justify-items-center gap-1">
                <Loader2 className="size-4 animate-spin" />
                {!small && label}
              </span>
            ) : (
              <span>{name}: только звук</span>
            )}
          </div>
        )}
        {/* Me (muted, mirrored). */}
        {!small && (
          <div className="absolute right-1 top-1 h-14 w-11 overflow-hidden rounded-md border border-white/30 bg-neutral-800 sm:h-16 sm:w-20">
            {call.camOn && !call.audioOnly ? (
              <StreamVideo stream={call.local} muted mirror className="size-full" />
            ) : (
              <VideoOff className="m-auto mt-4 size-4 text-white/60" />
            )}
          </div>
        )}
        {call.status === "connected" && !small && (
          <span className="absolute bottom-10 left-1.5 max-w-[80%] truncate rounded bg-black/50 px-1.5 text-[11px] text-white">{name}</span>
        )}
        <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-gradient-to-t from-black/80 to-transparent p-1">
          <RoundButton label={call.micOn ? "Выключить микрофон" : "Включить микрофон"} onClick={call.toggleMic} off={!call.micOn}>
            {call.micOn ? <Mic /> : <MicOff />}
          </RoundButton>
          {!call.audioOnly && !small && (
            <RoundButton label={call.camOn ? "Выключить камеру" : "Включить камеру"} onClick={call.toggleCam} off={!call.camOn}>
              {call.camOn ? <Video /> : <VideoOff />}
            </RoundButton>
          )}
          <RoundButton label={small ? "Увеличить" : "Уменьшить"} onClick={() => setSmall((s) => !s)}>
            {small ? <Maximize2 /> : <Minimize2 />}
          </RoundButton>
          <RoundButton label="Завершить звонок" onClick={call.stop} danger testId="video-call-end">
            <PhoneOff />
          </RoundButton>
        </div>
      </div>
    </div>
  );
}

function RoundButton(props: { label: string; onClick: () => void; off?: boolean; danger?: boolean; testId?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      onClick={props.onClick}
      data-testid={props.testId}
      className={cn(
        "grid size-7 place-items-center rounded-full text-white transition [&_svg]:size-3.5",
        props.danger ? "bg-red-600 hover:bg-red-500" : props.off ? "bg-white/90 text-black" : "bg-white/20 hover:bg-white/30",
      )}
    >
      {props.children}
    </button>
  );
}

function clamp(p: { x: number; y: number }, el: HTMLElement | null) {
  const w = el?.offsetWidth ?? 140;
  const h = el?.offsetHeight ?? 180;
  return {
    x: Math.min(Math.max(4, p.x), window.innerWidth - w - 4),
    y: Math.min(Math.max(4, p.y), window.innerHeight - h - 4),
  };
}
