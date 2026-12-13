import type { Metadata } from "next";
import { HistoryView } from "./history-view";

export const metadata: Metadata = { title: "История" };

export default function HistoryPage() {
  return <HistoryView />;
}
