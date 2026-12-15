"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Color } from "@/lib/chess/rules";
import { api } from "@/lib/client/api";
import { credentialFor } from "@/lib/client/identity";
import { getBrowserSupabase } from "@/lib/client/supabase";

/**
 * Peer-to-peer video + voice call between the two players (WebRTC).
 *
 * Camera and microphone go straight from one browser to the other; the server
 * never sees them. Signalling (offer / answer / ICE candidates) travels over a
 * Realtime broadcast channel derived from the game's secret channel name, which
 * only the two seated players know.
 *
 * Protocol: a side that turns its camera on sends "join". A side already in the
 * call answers "here"; both then start a fresh connection and White makes the
 * offer, so exactly one offer is made whoever joins first. "ping"/"incall" lets
 * a freshly opened page learn that the opponent is already waiting in the call.
 */

export type CallStatus = "idle" | "starting" | "waiting" | "connecting" | "connected" | "unavailable";

type Signal =
  | { t: "ping" }
  | { t: "incall" }
  | { t: "join" }
  | { t: "here" }
  | { t: "leave" }
  | { t: "offer"; sdp: RTCSessionDescriptionInit }
  | { t: "answer"; sdp: RTCSessionDescriptionInit }
  | { t: "ice"; c: RTCIceCandidateInit };

const FALLBACK_ICE: RTCIceServer[] = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];

export interface VideoCall {
  /** False when this browser or deployment cannot do calls (no WebRTC / no Realtime). */
  supported: boolean;
  status: CallStatus;
  /** The opponent has turned their camera on and is waiting for us. */
  incoming: boolean;
  local: MediaStream | null;
  remote: MediaStream | null;
  micOn: boolean;
  camOn: boolean;
  /** We only got the microphone (no camera, or camera refused). */
  audioOnly: boolean;
  error: string | null;
  start: () => Promise<void>;
  stop: () => void;
  toggleMic: () => void;
  toggleCam: () => void;
  dismissIncoming: () => void;
}

export function useVideoCall(opts: { gameId: string; channel: string | undefined; you: Color | undefined; enabled: boolean }): VideoCall {
  const { gameId, channel: gameChannel, you, enabled } = opts;
  const [status, setStatus] = useState<CallStatus>("idle");
  const [incoming, setIncoming] = useState(false);
  const [local, setLocal] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [audioOnly, setAudioOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const inCallRef = useRef(false);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const iceServers = useRef<RTCIceServer[] | null>(null);

  const supported =
    typeof window !== "undefined" &&
    typeof RTCPeerConnection !== "undefined" &&
    !!navigator.mediaDevices?.getUserMedia &&
    !!getBrowserSupabase() &&
    !!gameChannel;

  const send = useCallback(
    (msg: Signal) => {
      void channelRef.current?.send({ type: "broadcast", event: "rtc", payload: { ...msg, from: you } });
    },
    [you],
  );

  const closePeer = useCallback(() => {
    const pc = pcRef.current;
    pcRef.current = null;
    pendingIce.current = [];
    if (pc) {
      pc.ontrack = null;
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    setRemote(null);
  }, []);

  const makeOffer = useCallback(
    async (iceRestart = false) => {
      const pc = pcRef.current;
      if (!pc) return;
      try {
        const offer = await pc.createOffer({ iceRestart });
        await pc.setLocalDescription(offer);
        if (pc.localDescription) send({ t: "offer", sdp: pc.localDescription.toJSON() });
      } catch (err) {
        console.warn("[call] offer failed", err);
      }
    },
    [send],
  );

  const newPeer = useCallback(() => {
    closePeer();
    const pc = new RTCPeerConnection({ iceServers: iceServers.current ?? FALLBACK_ICE });
    pcRef.current = pc;
    const stream = localRef.current;
    if (stream) for (const track of stream.getTracks()) pc.addTrack(track, stream);
    // Always ask to receive both, even when we send audio only.
    if (!stream?.getVideoTracks().length) pc.addTransceiver("video", { direction: "recvonly" });
    pc.ontrack = (e) => {
      if (pcRef.current !== pc) return;
      setRemote(e.streams[0] ?? new MediaStream([e.track]));
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) send({ t: "ice", c: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      const s = pc.connectionState;
      if (s === "connected") setStatus("connected");
      else if (s === "connecting" || s === "new") setStatus("connecting");
      else if (s === "disconnected") setStatus("connecting");
      else if (s === "failed") {
        setStatus("connecting");
        // Try again with fresh network routes; only White offers.
        if (you === "w") void makeOffer(true);
      }
    };
    setStatus("connecting");
    return pc;
  }, [closePeer, send, makeOffer, you]);

  const flushIce = useCallback(async (pc: RTCPeerConnection) => {
    const queued = pendingIce.current;
    pendingIce.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        /* stale candidate */
      }
    }
  }, []);

  // Signalling handler, kept in a ref so the subscription never re-subscribes.
  const onSignal = useRef<(msg: Signal) => void>(() => {});
  const handleSignal = (msg: Signal) => {
    const inCall = inCallRef.current;
    switch (msg.t) {
      case "ping":
        if (inCall) send({ t: "incall" });
        return;
      case "incall":
        if (!inCall) setIncoming(true);
        return;
      case "join":
        if (!inCall) {
          setIncoming(true);
          return;
        }
        newPeer();
        send({ t: "here" });
        if (you === "w") void makeOffer();
        return;
      case "here":
        if (!inCall) return;
        newPeer();
        if (you === "w") void makeOffer();
        return;
      case "leave":
        setIncoming(false);
        if (inCall) {
          closePeer();
          setStatus("waiting");
        }
        return;
      case "offer": {
        if (!inCall) return;
        const pc = pcRef.current ?? newPeer();
        void (async () => {
          try {
            await pc.setRemoteDescription(msg.sdp);
            await flushIce(pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            if (pc.localDescription) send({ t: "answer", sdp: pc.localDescription.toJSON() });
          } catch (err) {
            console.warn("[call] answer failed", err);
          }
        })();
        return;
      }
      case "answer": {
        const pc = pcRef.current;
        if (!inCall || !pc || pc.signalingState !== "have-local-offer") return;
        void pc
          .setRemoteDescription(msg.sdp)
          .then(() => flushIce(pc))
          .catch((err) => console.warn("[call] remote answer failed", err));
        return;
      }
      case "ice": {
        const pc = pcRef.current;
        if (!inCall || !pc) return;
        if (pc.remoteDescription) void pc.addIceCandidate(msg.c).catch(() => {});
        else pendingIce.current.push(msg.c);
        return;
      }
    }
  };

  useEffect(() => {
    onSignal.current = handleSignal;
  });

  // Signalling channel: subscribed for the whole game so we can see an incoming call.
  useEffect(() => {
    const supabase = getBrowserSupabase();
    if (!enabled || !supabase || !gameChannel || !you) return;
    const ch = supabase.channel(`${gameChannel}:rtc`, { config: { broadcast: { self: false } } });
    channelRef.current = ch;
    ch.on("broadcast", { event: "rtc" }, ({ payload }) => {
      const msg = payload as (Signal & { from?: Color }) | null;
      if (!msg || typeof msg.t !== "string" || msg.from === you) return;
      onSignal.current(msg);
    }).subscribe((s) => {
      if (s !== "SUBSCRIBED") return;
      // Tell the opponent we're (still) here, or ask whether they're waiting in a call.
      void ch.send({ type: "broadcast", event: "rtc", payload: { t: inCallRef.current ? "join" : "ping", from: you } });
    });
    return () => {
      if (channelRef.current === ch) channelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [enabled, gameChannel, you]);

  const stop = useCallback(() => {
    if (inCallRef.current) send({ t: "leave" });
    inCallRef.current = false;
    closePeer();
    localRef.current?.getTracks().forEach((t) => t.stop());
    localRef.current = null;
    setLocal(null);
    setStatus("idle");
  }, [send, closePeer]);

  // Leaving the page (or the game) ends the call and releases the camera.
  useEffect(() => {
    const bye = () => {
      if (inCallRef.current) send({ t: "leave" });
    };
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
    };
  }, [send]);
  useEffect(() => () => stop(), [stop]);

  const start = useCallback(async () => {
    if (inCallRef.current || !supported) return;
    setError(null);
    setIncoming(false);
    setStatus("starting");
    if (!iceServers.current) {
      try {
        iceServers.current = (await api.getRtcConfig(gameId, credentialFor(gameId))).iceServers;
      } catch {
        iceServers.current = FALLBACK_ICE;
      }
    }
    let stream: MediaStream;
    let onlyAudio = false;
    const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio,
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } },
      });
    } catch (err) {
      const name = (err as DOMException)?.name;
      try {
        // No camera, or the camera is busy: fall back to voice only.
        if (name === "NotAllowedError" || name === "SecurityError") throw err;
        stream = await navigator.mediaDevices.getUserMedia({ audio });
        onlyAudio = true;
      } catch (err2) {
        const n = (err2 as DOMException)?.name;
        setError(
          n === "NotAllowedError" || n === "SecurityError"
            ? "Нет доступа к камере и микрофону. Разрешите их в настройках браузера (значок слева от адреса) и попробуйте снова."
            : "Не удалось включить камеру или микрофон.",
        );
        setStatus("idle");
        return;
      }
    }
    localRef.current = stream;
    inCallRef.current = true;
    setLocal(stream);
    setAudioOnly(onlyAudio);
    setMicOn(true);
    setCamOn(!onlyAudio);
    setStatus("waiting");
    send({ t: "join" });
  }, [gameId, send, supported]);

  const toggleMic = useCallback(() => {
    const tracks = localRef.current?.getAudioTracks() ?? [];
    const next = !tracks.some((t) => t.enabled);
    tracks.forEach((t) => (t.enabled = next));
    setMicOn(next);
  }, []);

  const toggleCam = useCallback(() => {
    const tracks = localRef.current?.getVideoTracks() ?? [];
    const next = !tracks.some((t) => t.enabled);
    tracks.forEach((t) => (t.enabled = next));
    setCamOn(next);
  }, []);

  return {
    supported,
    status: supported ? status : "unavailable",
    incoming: incoming && status === "idle",
    local,
    remote,
    micOn,
    camOn,
    audioOnly,
    error,
    start,
    stop,
    toggleMic,
    toggleCam,
    dismissIncoming: () => setIncoming(false),
  };
}
