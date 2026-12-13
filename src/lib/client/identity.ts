"use client";

import type { Color } from "@/lib/chess/rules";

/**
 * Registration-free identity kept in this browser's localStorage.
 *
 *  - profileKey: secret that ties this browser to its game history (server
 *    stores only its SHA-256 hash). Exportable for use on another device.
 *  - seats: per-game secret seat tokens (White or Black), never shared.
 */
const PROFILE_KEY = "pchess.profile.v1";
const SEATS_KEY = "pchess.seats.v1";
const NAME_KEY = "pchess.name.v1";

export interface SeatRecord {
  token: string;
  color: Color;
  savedAt: number;
}

function read<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or disabled (private mode): the session still works in memory.
  }
}

export const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

export function getProfileKey(): string | null {
  const k = read<string | null>(PROFILE_KEY, null);
  return k && TOKEN_RE.test(k) ? k : null;
}

export function setProfileKey(key: string) {
  if (TOKEN_RE.test(key)) write(PROFILE_KEY, key);
}

export function getSavedName(): string {
  return read<string>(NAME_KEY, "");
}

export function saveName(name: string) {
  write(NAME_KEY, name);
}

export function getSeats(): Record<string, SeatRecord> {
  return read<Record<string, SeatRecord>>(SEATS_KEY, {});
}

export function getSeat(gameId: string): SeatRecord | null {
  return getSeats()[gameId] ?? null;
}

export function saveSeat(gameId: string, token: string, color: Color) {
  if (!TOKEN_RE.test(token)) return;
  const seats = getSeats();
  seats[gameId] = { token, color, savedAt: Date.now() };
  write(SEATS_KEY, seats);
}

export function forgetSeat(gameId: string) {
  const seats = getSeats();
  delete seats[gameId];
  write(SEATS_KEY, seats);
}

/** Credential to authenticate for a game: its seat token, else the profile key. */
export function credentialFor(gameId: string): string | null {
  return getSeat(gameId)?.token ?? getProfileKey();
}

/** Forget this browser's identity (used when signing out of the email account). */
export function clearIdentity() {
  try {
    for (const k of [PROFILE_KEY, SEATS_KEY, INVITES_KEY]) window.localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

export function newId(): string {
  return crypto.randomUUID();
}

// Invitation tokens the host created (only a hash is stored on the server).
const INVITES_KEY = "pchess.invites.v1";

export function saveInvite(gameId: string, token: string) {
  if (!TOKEN_RE.test(token)) return;
  const all = read<Record<string, string>>(INVITES_KEY, {});
  all[gameId] = token;
  write(INVITES_KEY, all);
}

export function getInvite(gameId: string): string | null {
  return read<Record<string, string>>(INVITES_KEY, {})[gameId] ?? null;
}

/**
 * Consume a private resume link of the form /game/<id>#key=<seat>&invite=<invite>.
 * Stores the secrets locally and removes them from the address bar.
 */
export function consumeResumeFragment(gameId: string): boolean {
  if (typeof window === "undefined" || !window.location.hash) return false;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const key = params.get("key");
  const color = params.get("c") === "b" ? "b" : "w";
  const invite = params.get("invite");
  let stored = false;
  if (key && TOKEN_RE.test(key)) {
    saveSeat(gameId, key, color);
    stored = true;
  }
  if (invite) saveInvite(gameId, invite);
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  return stored;
}

export function resumeLink(origin: string, gameId: string): string | null {
  const seat = getSeat(gameId);
  if (!seat) return null;
  const p = new URLSearchParams({ key: seat.token, c: seat.color });
  const invite = getInvite(gameId);
  if (invite && seat.color === "w") p.set("invite", invite);
  return `${origin}/game/${gameId}#${p.toString()}`;
}

export function inviteLink(origin: string, gameId: string): string | null {
  const invite = getInvite(gameId);
  return invite ? `${origin}/game/${gameId}?invite=${encodeURIComponent(invite)}` : null;
}
