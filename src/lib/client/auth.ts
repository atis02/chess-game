"use client";

import { useEffect, useState } from "react";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { api } from "./api";
import { clearIdentity, getProfileKey, getSavedName, setProfileKey } from "./identity";

/**
 * Email accounts (Supabase Auth, passwordless). The browser only holds the
 * public anon key; the server verifies the session before linking anything.
 */
let client: SupabaseClient | null | undefined;

export function getAuthClient(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  client =
    url && anon
      ? createClient(url, anon, {
          auth: {
            storageKey: "pchess.auth.v1",
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
            // The link from the email may be opened in another browser (e.g. the
            // mail app's), so it must carry the session itself: implicit flow.
            flowType: "implicit",
          },
        })
      : null;
  return client;
}

export function accountsEnabled() {
  return !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

/** Current session, kept in sync with sign-in / sign-out / token refresh. */
export function useSession(): { session: Session | null; loading: boolean } {
  const [state, setState] = useState<{ session: Session | null; loading: boolean }>({ session: null, loading: true });
  useEffect(() => {
    const sb = getAuthClient();
    if (!sb) {
      queueMicrotask(() => setState({ session: null, loading: false }));
      return;
    }
    let alive = true;
    sb.auth.getSession().then(({ data }) => alive && setState({ session: data.session, loading: false }));
    const { data } = sb.auth.onAuthStateChange((_event, session) => {
      if (alive) setState({ session, loading: false });
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return state;
}

/** Send the sign-in email (a link and, if the template includes it, a 6-digit code). */
export async function sendSignInEmail(email: string): Promise<void> {
  const sb = getAuthClient();
  if (!sb) throw new Error("Вход по почте не настроен.");
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true, emailRedirectTo: `${window.location.origin}/account` },
  });
  if (error) throw new Error(authMessage(error.message, error.status));
}

export async function verifyEmailCode(email: string, code: string): Promise<void> {
  const sb = getAuthClient();
  if (!sb) throw new Error("Вход по почте не настроен.");
  const { error } = await sb.auth.verifyOtp({ email, token: code, type: "email" });
  if (error) throw new Error(authMessage(error.message, error.status));
}

/** Attach this browser (and its game history) to the signed-in account. */
export async function linkThisBrowser(session: Session) {
  const res = await api.linkAccount(session.access_token, getProfileKey(), getSavedName() || null);
  setProfileKey(res.profileKey);
  return res;
}

export async function signOut() {
  await getAuthClient()?.auth.signOut();
  // This browser no longer belongs to the account: forget its keys. Signing in
  // again brings every game back.
  clearIdentity();
}

function authMessage(message: string, status?: number): string {
  if (status === 429 || /rate limit|too many/i.test(message)) {
    return "Слишком много писем. Подождите немного и попробуйте снова.";
  }
  if (/expired|invalid/i.test(message)) return "Код неверный или устарел. Запросите новое письмо.";
  if (/email/i.test(message) && /invalid|format/i.test(message)) return "Проверьте адрес почты.";
  if (/signups not allowed/i.test(message)) return "Регистрация отключена в настройках Supabase.";
  return `Не удалось войти: ${message}`;
}
