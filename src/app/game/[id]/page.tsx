import { Suspense } from "react";
import type { Metadata } from "next";
import { GameRoute } from "@/components/game/game-route";
import { FullPageSpinner } from "@/components/game/states";

export const metadata: Metadata = { title: "Партия" };

export default function GamePage() {
  return (
    <Suspense fallback={<FullPageSpinner label="Загрузка партии…" />}>
      <GameRoute />
    </Suspense>
  );
}
