import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
  email: string | null;
}

/** Checks a sign-in session token (Supabase Auth access token) on the server. */
export interface AuthVerifier {
  verify(accessToken: string): Promise<AuthUser | null>;
}

export class SupabaseAuthVerifier implements AuthVerifier {
  constructor(private db: SupabaseClient) {}

  async verify(accessToken: string): Promise<AuthUser | null> {
    const { data, error } = await this.db.auth.getUser(accessToken);
    if (error || !data.user) return null;
    if (!data.user.email_confirmed_at && !data.user.confirmed_at) return null;
    return { id: data.user.id, email: data.user.email ?? null };
  }
}

/**
 * Test-only verifier for the in-memory backend: accepts "test:<uuid>:<email>".
 * The memory backend is refused on Vercel, so this never runs in production.
 */
export class TestAuthVerifier implements AuthVerifier {
  async verify(accessToken: string): Promise<AuthUser | null> {
    const m = /^test:([0-9a-f-]{36}):(.+)$/.exec(accessToken);
    return m ? { id: m[1], email: m[2] } : null;
  }
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization");
  const m = h && /^Bearer\s+(\S{10,4096})$/i.exec(h);
  return m ? m[1] : null;
}
