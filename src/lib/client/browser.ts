"use client";

import { toast } from "sonner";

export async function copyText(text: string, what = "Ссылка") {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Скопировано: ${what.toLowerCase()}`);
  } catch {
    // Fallback for older browsers / insecure contexts.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      toast.success(`Скопировано: ${what.toLowerCase()}`);
    } catch {
      toast.error("Не удалось скопировать автоматически — скопируйте вручную.");
    }
    ta.remove();
  }
}

export function downloadText(filename: string, text: string, type = "application/x-chess-pgn") {
  const blob = new Blob([text], { type: `${type};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pgnFilename(white: string | null, black: string | null, iso: string) {
  const safe = (s: string | null) => (s ?? "igrok").replace(/[^\p{L}\p{N}_-]+/gu, "_").slice(0, 20);
  return `${safe(white)}_vs_${safe(black)}_${iso.slice(0, 10)}.pgn`;
}
