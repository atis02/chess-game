"use client";

import type { TimeControlId } from "@/lib/chess/time-control";
import type { Color } from "@/lib/chess/rules";
import type {
  ApiErrorBody,
  GameAction,
  HistoryResponse,
  InvitePreview,
  StoredCoachReport,
  PlayerGameView,
  PublicGameState,
} from "@/lib/game/types";

export class ApiError extends Error {
  constructor(
    public code: string,
    message: string,
    public status: number,
    public state?: PublicGameState,
  ) {
    super(message);
    this.name = "ApiError";
  }
  /** True when the request never got an answer (offline, DNS, timeout, 5xx gateway). */
  get isNetwork() {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

async function request<T>(
  path: string,
  init: RequestInit & { token?: string | null; bearer?: string | null; timeoutMs?: number } = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body) headers.set("Content-Type", "application/json");
  if (init.token) headers.set("x-player-token", init.token);
  if (init.bearer) headers.set("Authorization", `Bearer ${init.bearer}`);
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(init.timeoutMs ?? 12_000),
    });
  } catch {
    throw new ApiError("network", "Нет связи с сервером. Проверьте подключение к интернету.", 0);
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON (e.g. a proxy error page)
  }
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(
      err?.code ?? "http_" + res.status,
      err?.message ?? `Сервер ответил ошибкой (${res.status}).`,
      res.status,
      (body as ApiErrorBody | null)?.state,
    );
  }
  return body as T;
}

const post = <T>(path: string, data: unknown, token?: string | null) =>
  request<T>(path, { method: "POST", body: JSON.stringify(data), token });

export interface CreatedGame {
  gameId: string;
  color: Color;
  seatToken: string;
  inviteToken: string;
  profileKey: string;
}

export interface SeatGrant {
  gameId: string;
  color: Color;
  seatToken: string | null;
  profileKey?: string;
}

export const api = {
  createGame: (name: string, timeControl: TimeControlId, profileKey: string | null) =>
    post<CreatedGame>("/api/games", { name, timeControl, profileKey }),
  previewInvite: (gameId: string, inviteToken: string) =>
    post<InvitePreview>(`/api/games/${gameId}/invite`, { inviteToken }),
  joinGame: (gameId: string, inviteToken: string, name: string, profileKey: string | null) =>
    post<SeatGrant>(`/api/games/${gameId}/join`, { inviteToken, name, profileKey }),
  getGame: (gameId: string, token: string | null) =>
    request<PlayerGameView>(`/api/games/${gameId}`, { token, timeoutMs: 10_000 }),
  move: (
    gameId: string,
    token: string | null,
    body: { from: string; to: string; promotion?: string; expectedPly: number; clientMoveId: string },
  ) => post<PlayerGameView & { duplicate: boolean }>(`/api/games/${gameId}/move`, body, token),
  action: (gameId: string, token: string | null, action: GameAction) =>
    post<PlayerGameView>(`/api/games/${gameId}/action`, { action }, token),
  rematch: (gameId: string, token: string | null) => post<SeatGrant>(`/api/games/${gameId}/rematch`, {}, token),
  history: (profileKey: string) => post<HistoryResponse>("/api/history", { profileKey }),
  linkAccount: (accessToken: string, profileKey: string | null, name: string | null) =>
    request<{ profileKey: string; email: string | null; linkedBrowsers: number }>("/api/account/link", {
      method: "POST",
      body: JSON.stringify({ profileKey, name: name || null }),
      bearer: accessToken,
    }),
  getRtcConfig: (gameId: string, token: string | null) =>
    request<{ iceServers: RTCIceServer[] }>(`/api/games/${gameId}/rtc`, { token, timeoutMs: 10_000 }),
  getCoach: (gameId: string, token: string | null) =>
    request<{ report: StoredCoachReport | null; available: boolean }>(`/api/games/${gameId}/coach`, { token }),
  requestCoach: (gameId: string, token: string | null, evals: { e: number; b: string | null }[]) =>
    request<StoredCoachReport>(`/api/games/${gameId}/coach`, {
      method: "POST",
      body: JSON.stringify({ evals }),
      token,
      timeoutMs: 130_000,
    }),
};
