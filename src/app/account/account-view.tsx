"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, History, Loader2, LogOut, Mail, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { accountsEnabled, linkThisBrowser, sendSignInEmail, signOut, useSession, verifyEmailCode } from "@/lib/client/auth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AccountView() {
  const { session, loading } = useSession();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ state: "idle" | "linking" | "done" | "error"; browsers?: number; error?: string }>({
    state: "idle",
  });
  const linkedFor = useRef<string | null>(null);

  // Once signed in, attach this browser and its games to the account.
  useEffect(() => {
    if (!session || linkedFor.current === session.user.id) return;
    linkedFor.current = session.user.id;
    queueMicrotask(() => setLink({ state: "linking" }));
    linkThisBrowser(session)
      .then((r) => setLink({ state: "done", browsers: r.linkedBrowsers }))
      .catch((e: Error) => {
        linkedFor.current = null;
        setLink({ state: "error", error: e.message });
      });
  }, [session]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const addr = email.trim().toLowerCase();
    if (!EMAIL_RE.test(addr)) {
      toast.error("Введите правильный адрес почты.");
      return;
    }
    setBusy(true);
    try {
      await sendSignInEmail(addr);
      setSentTo(addr);
      toast.success("Письмо отправлено. Проверьте почту (и папку «Спам»).");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!sentTo || !/^\d{6,8}$/.test(code.trim())) {
      toast.error("Введите код из письма.");
      return;
    }
    setBusy(true);
    try {
      await verifyEmailCode(sentTo, code.trim());
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    await signOut();
    linkedFor.current = null;
    setLink({ state: "idle" });
    setBusy(false);
    toast.success("Вы вышли. Чтобы снова увидеть свои партии, войдите по почте.");
  }

  if (!accountsEnabled()) {
    return (
      <Shell>
        <Card>
          <CardHeader>
            <CardTitle>Вход по почте недоступен</CardTitle>
            <CardDescription>На этом сервере не настроен Supabase, поэтому аккаунты отключены.</CardDescription>
          </CardHeader>
        </Card>
      </Shell>
    );
  }

  if (loading) {
    return (
      <Shell>
        <div className="flex items-center justify-center gap-2 py-16 text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Загрузка…
        </div>
      </Shell>
    );
  }

  if (session) {
    return (
      <Shell>
        <Card data-testid="account-signed-in">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" /> Вы вошли
            </CardTitle>
            <CardDescription>
              Аккаунт: <b className="text-foreground">{session.user.email}</b>
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4">
            {link.state === "linking" && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Привязываем партии этого браузера к аккаунту…
              </p>
            )}
            {link.state === "done" && (
              <p className="text-sm text-muted-foreground" data-testid="account-linked">
                Все партии этого браузера привязаны к аккаунту
                {link.browsers && link.browsers > 1 ? ` (устройств с этим аккаунтом: ${link.browsers})` : ""}. Войдите с
                этой же почтой на другом телефоне или компьютере — там появятся та же история и статистика, и можно будет
                продолжить незаконченные партии.
              </p>
            )}
            {link.state === "error" && (
              <div className="grid gap-2">
                <p className="text-sm text-red-300">{link.error}</p>
                <Button variant="secondary" onClick={() => session && linkThisBrowser(session).then(
                  (r) => setLink({ state: "done", browsers: r.linkedBrowsers }),
                  (e: Error) => setLink({ state: "error", error: e.message }),
                )}>
                  Попробовать снова
                </Button>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <Button asChild>
                <Link href="/history">
                  <History /> Мои партии и статистика
                </Link>
              </Button>
              <Button variant="secondary" onClick={() => void logout()} disabled={busy}>
                <LogOut /> Выйти
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              После выхода этот браузер «забудет» ваши партии. Они останутся в аккаунте и вернутся при следующем входе.
            </p>
          </CardContent>
        </Card>
      </Shell>
    );
  }

  return (
    <Shell>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Mail className="size-5 text-success" /> Вход и регистрация по почте
          </CardTitle>
          <CardDescription>
            Без пароля: мы пришлём письмо со ссылкой для входа. Если аккаунта ещё нет, он создастся автоматически, и к нему
            привяжутся все партии этого браузера.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5">
          <form onSubmit={send} className="grid gap-2">
            <Label htmlFor="email">Почта</Label>
            <div className="flex gap-2">
              <Input
                id="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                data-testid="email-input"
              />
              <Button type="submit" disabled={busy}>
                {busy && !sentTo ? <Loader2 className="animate-spin" /> : <Mail />} Получить письмо
              </Button>
            </div>
          </form>

          {sentTo && (
            <div className="grid gap-3 rounded-lg border border-border/70 bg-black/15 p-4 text-sm">
              <p>
                Письмо отправлено на <b>{sentTo}</b>. Откройте его и нажмите ссылку — вы войдёте автоматически (можно
                открыть и на другом устройстве: тогда войдёт то устройство).
              </p>
              <form onSubmit={verify} className="grid gap-2">
                <Label htmlFor="code">Или введите код из письма, если он там есть</Label>
                <div className="flex gap-2">
                  <Input
                    id="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    maxLength={8}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  />
                  <Button type="submit" variant="secondary" disabled={busy}>
                    Войти
                  </Button>
                </div>
              </form>
            </div>
          )}

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <ShieldCheck className="mt-0.5 size-4 shrink-0" />
            Почта нужна только для входа. Мы не рассылаем писем и никому её не показываем — сопернику видно только ваше имя.
          </p>
        </CardContent>
      </Card>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto w-full max-w-xl px-4 py-8 sm:py-12">{children}</div>;
}
