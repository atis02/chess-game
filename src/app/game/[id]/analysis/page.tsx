import { Suspense } from "react";
import type { Metadata } from "next";
import { AnalysisView } from "@/components/game/analysis-view";
import { FullPageSpinner } from "@/components/game/states";

export const metadata: Metadata = { title: "Game review" };

export default function AnalysisPage() {
  return (
    <Suspense fallback={<FullPageSpinner label="Loading game…" />}>
      <AnalysisView />
    </Suspense>
  );
}
