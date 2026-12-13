import "server-only";
import { createClient } from "@supabase/supabase-js";
import { SupabaseAuthVerifier, TestAuthVerifier } from "./auth";
import { ClaudeCoach, FakeCoach, type Coach } from "./coach";
import { GeminiCoach } from "./gemini-coach";
import { createGameService, type GameService } from "./game-service";
import { MemoryRepository } from "./memory-repository";
import { SupabaseBroadcaster, SupabaseRepository } from "./supabase-repository";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const globalForService = globalThis as unknown as { __chessService?: GameService };

/**
 * Returns the process-wide game service.
 *
 * Production: Supabase PostgreSQL + Realtime, using the service-role key which
 * only ever exists on the server.
 *
 * Local testing without Supabase: set CHESS_BACKEND=memory (refused on Vercel).
 * Data then lives in process memory and clients fall back to polling.
 */
export function getService(): GameService {
  if (globalForService.__chessService) return globalForService.__chessService;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  // AI coach: Gemini if GEMINI_API_KEY is set, otherwise Claude if ANTHROPIC_API_KEY is set.
  const geminiKey = process.env.GEMINI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const claude: Coach | null = geminiKey
    ? new GeminiCoach(geminiKey, process.env.GEMINI_MODEL || undefined)
    : anthropicKey
      ? new ClaudeCoach(anthropicKey)
      : null;

  if (process.env.CHESS_BACKEND === "memory") {
    if (process.env.VERCEL) throw new ConfigError("The in-memory backend cannot be used on Vercel.");
    console.warn("[chess] Using the IN-MEMORY backend. Games are lost on restart. Do not use in production.");
    globalForService.__chessService = createGameService({
      repo: new MemoryRepository(),
      broadcaster: { publish: async () => {} },
      auth: new TestAuthVerifier(),
      coach: claude ?? (process.env.CHESS_FAKE_COACH === "1" ? new FakeCoach() : null),
    });
    return globalForService.__chessService;
  }

  if (!url || !serviceKey) {
    throw new ConfigError(
      "Сервер не настроен: задайте NEXT_PUBLIC_SUPABASE_URL и SUPABASE_SERVICE_ROLE_KEY.",
    );
  }

  const db = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  globalForService.__chessService = createGameService({
    repo: new SupabaseRepository(db),
    broadcaster: new SupabaseBroadcaster(url.replace(/\/$/, ""), serviceKey),
    auth: new SupabaseAuthVerifier(db),
    coach: claude,
  });
  return globalForService.__chessService;
}
