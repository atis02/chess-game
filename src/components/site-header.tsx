"use client";

import Link from "next/link";
import { defaultPieces } from "react-chessboard";
import { History, Plus } from "lucide-react";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <span className="grid size-8 place-items-center rounded-lg bg-primary p-1 shadow-inner">
        {defaultPieces.wN({ svgStyle: { width: "100%", height: "100%" } })}
      </span>
      <span className="text-[1.05rem] text-foreground">
        Private<span className="text-success">Chess</span>
      </span>
    </span>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-[#161512]/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
        <Link href="/" aria-label="Home">
          <Logo />
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          <Link href="/#create" className="flex items-center gap-1.5 rounded-md px-3 py-2 text-foreground/80 hover:bg-accent hover:text-foreground">
            <Plus className="size-4" />
            <span className="hidden sm:inline">New game</span>
          </Link>
          <Link href="/history" className="flex items-center gap-1.5 rounded-md px-3 py-2 text-foreground/80 hover:bg-accent hover:text-foreground">
            <History className="size-4" />
            <span className="hidden sm:inline">History</span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
