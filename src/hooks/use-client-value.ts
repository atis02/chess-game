"use client";

import { useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * Read a browser-only value (localStorage, window.location) without a
 * hydration mismatch: the server snapshot is `fallback`. The getter must
 * return a primitive or a stable reference.
 */
export function useClientValue<T>(getter: () => T, fallback: T): T {
  return useSyncExternalStore(noopSubscribe, getter, () => fallback);
}
