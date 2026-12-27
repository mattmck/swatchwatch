"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toLocalIsoDate } from "@/lib/mani-log";

const CHECK_INTERVAL_MS = 60_000;

function useCheckedDay(): { iso: string; check: () => void } {
  const [iso, setIso] = useState(() => toLocalIsoDate(new Date()));
  const check = useCallback(() => setIso(toLocalIsoDate(new Date())), []);
  useEffect(() => {
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [check]);
  return { iso, check };
}

/** Today's local date (`YYYY-MM-DD`), also after midnight on a page or installed app left open. */
export function useTodayIso(): string {
  return useCheckedDay().iso;
}

/**
 * The same day as a `Date` (local noon), for date rules; the object stays the same until the day changes.
 * `check` looks at the clock at once, for something shown just now: by itself the day can be a minute late.
 */
export function useToday(): { today: Date; check: () => void } {
  const { iso, check } = useCheckedDay();
  const today = useMemo(() => new Date(`${iso}T12:00:00`), [iso]);
  return { today, check };
}
