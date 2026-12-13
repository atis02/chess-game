"use client";

import { useSyncExternalStore } from "react";

/** Small persisted UI preferences (board style, sound), shared across components. */
export interface Prefs {
  board3d: boolean;
  sound: boolean;
}

const KEY = "pchess.prefs.v1";
const DEFAULTS: Prefs = { board3d: false, sound: true };
const EVENT = "pchess-prefs";

let cachedRaw: string | null | undefined;
let cached: Prefs = DEFAULTS;

function read(): Prefs {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    try {
      cached = { ...DEFAULTS, ...(raw ? (JSON.parse(raw) as Partial<Prefs>) : {}) };
    } catch {
      cached = DEFAULTS;
    }
  }
  return cached;
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]) {
  const next = { ...read(), [key]: value };
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(EVENT));
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribe, read, () => DEFAULTS);
}
