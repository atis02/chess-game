"use client";

import Link from "next/link";
import { defaultPieces } from "react-chessboard";
import { History, LogIn, Plus, UserRound } from "lucide-react";
import { useSession } from "@/lib/client/auth";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <span className="grid size-8 place-items-center rounded-lg bg-primary p-1 shadow-inner">
        {defaultPieces.wN({ svgStyle: { width: "100%", height: "100%" } })}
      </span>
      <span className="text-[1.05rem] text-foreground">
        Шахматы<span className="text-success">Вдвоём</span>
      </span>
    </span>
  );
}

export function SiteHeader() {
  const { session } = useSession();
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-[#161512]/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
        <Link href="/" aria-label="На главную">
          <Logo />
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Link href="/#create" aria-label="Новая партия" className="flex items-center gap-1.5 rounded-md px-3 py-2 text-foreground/80 hover:bg-accent hover:text-foreground">
            <Plus className="size-4" />
            <span className="hidden sm:inline">Новая партия</span>
          </Link>
          <Link href="/history" aria-label="История" className="flex items-center gap-1.5 rounded-md px-3 py-2 text-foreground/80 hover:bg-accent hover:text-foreground">
            <History className="size-4" />
            <span className="hidden sm:inline">История</span>
          </Link>
          <Link
            href="/account"
            aria-label={session ? "Аккаунт" : "Войти"}
            data-testid="header-account"
            className="flex items-center gap-1.5 rounded-md px-3 py-2 text-foreground/80 hover:bg-accent hover:text-foreground"
          >
            {session ? <UserRound className="size-4 text-success" /> : <LogIn className="size-4" />}
            <span className="hidden sm:inline">{session ? "Аккаунт" : "Войти"}</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
