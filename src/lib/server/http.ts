import "server-only";
import { z } from "zod";
import { TIME_CONTROL_IDS } from "@/lib/chess/time-control";
import type { ApiErrorBody } from "@/lib/game/types";
import { ConfigError, getService } from "./container";
import { GameError } from "./game-service";
import { hashToken } from "./tokens";
import { isUuid } from "./supabase-repository";

// ------------------------------------------------------------------ schemas

const token = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, "Неверный ключ");

export const playerName = z
  .string()
  .transform((s) => s.replace(/[\u0000-\u001f\u007f<>]/g, "").replace(/\s+/g, " ").trim())
  .pipe(z.string().min(1, "Введите ваше имя").max(24, "Имя должно быть не длиннее 24 символов"));

export const createGameSchema = z.object({
  name: playerName,
  timeControl: z.enum(TIME_CONTROL_IDS),
  profileKey: token.nullish(),
});

export const joinGameSchema = z.object({
  inviteToken: token,
  name: playerName,
  profileKey: token.nullish(),
});

export const inviteSchema = z.object({ inviteToken: token });

const square = z.string().regex(/^[a-h][1-8]$/);
export const moveSchema = z.object({
  from: square,
  to: square,
  promotion: z.enum(["q", "r", "b", "n"]).optional(),
  expectedPly: z.number().int().min(0).max(10_000),
  clientMoveId: z.uuid(),
});

export const actionSchema = z.object({
  action: z.enum(["resign", "offer_draw", "accept_draw", "decline_draw", "claim_draw", "claim_timeout", "abort"]),
});

export const historySchema = z.object({ profileKey: token });

export const linkAccountSchema = z.object({
  profileKey: token.nullish(),
  name: playerName.nullish(),
});

const MATE_BOUND = 100_000;
export const coachSchema = z.object({
  evals: z
    .array(
      z.object({
        e: z.number().int().min(-MATE_BOUND).max(MATE_BOUND),
        b: z.string().regex(/^[a-h][1-8][a-h][1-8][qrbn]?$/).nullable(),
      }),
    )
    .min(2)
    .max(2001),
});

// ------------------------------------------------------------------ helpers

export function playerToken(req: Request): string | null {
  const t = req.headers.get("x-player-token");
  return t && /^[A-Za-z0-9_-]{32,128}$/.test(t) ? t : null;
}

/** Rate-limit key: a hash of the caller's IP (raw IPs are never stored). */
export function clientKey(req: Request): string | null {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = fwd || req.headers.get("x-real-ip") || null;
  return ip ? hashToken(`ip:${ip}`).slice(0, 32) : null;
}

export async function readJson<T>(req: Request, schema: z.ZodType<T>, maxBytes = 16_384): Promise<T> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new GameError("too_large", "Слишком большой запрос.", 413);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new GameError("bad_request", "Некорректный запрос.", 400);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Некорректный запрос.";
    throw new GameError("validation", msg, 400);
  }
  return parsed.data;
}

export function requireGameId(id: string): string {
  if (!isUuid(id)) throw new GameError("not_found", "Эта партия не существует или больше недоступна.", 404);
  return id.toLowerCase();
}

const NO_STORE = { "Cache-Control": "no-store" };

export function json(data: unknown, status = 200): Response {
  return Response.json(data, { status, headers: NO_STORE });
}

/** Wrap a handler: maps known errors to friendly JSON, hides internals. */
export async function handle(fn: (service: ReturnType<typeof getService>) => Promise<Response>): Promise<Response> {
  try {
    return await fn(getService());
  } catch (err) {
    if (err instanceof GameError) {
      const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
      if (err.state) body.state = err.state;
      return json(body, err.status);
    }
    if (err instanceof ConfigError) {
      console.error("[config]", err.message);
      return json({ error: { code: "not_configured", message: err.message } }, 503);
    }
    console.error("[api] unexpected error", err);
    return json(
      { error: { code: "server_error", message: "На сервере что-то пошло не так. Попробуйте ещё раз." } },
      500,
    );
  }
}
