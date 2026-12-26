"use client";

import { useEffect } from "react";
import { getFeatureFlags } from "@/lib/api";

/** Away for less than this, the server is still up (and the flags answer is cached for a minute). */
export const WARM_UP_AFTER_HIDDEN_MS = 5 * 60_000;

/**
 * Wakes the server when the user comes back to a page that was in the background, with the
 * cheapest GET there is, so the next real request does not wait for a cold start (12 s at the 95th
 * percentile on dev, #720). Opening the page needs nothing extra: its own first requests do it.
 */
export function useServerWarmUp(): void {
  useEffect(() => {
    let hiddenAt: number | null = document.visibilityState === "hidden" ? Date.now() : null;
    function handleVisibility() {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
      hiddenAt = null;
      // Best effort: whatever the user does next reports its own failure.
      if (away >= WARM_UP_AFTER_HIDDEN_MS) void getFeatureFlags().catch(() => undefined);
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);
}
