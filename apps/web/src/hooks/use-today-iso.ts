"use client";

import { useEffect, useMemo, useState } from "react";
import { toLocalIsoDate } from "@/lib/mani-log";

const CHECK_INTERVAL_MS = 60_000;

/** Today's local date (`YYYY-MM-DD`), also after midnight on a page or installed app left open. */
export function useTodayIso(): string {
  const [today, setToday] = useState(() => toLocalIsoDate(new Date()));
  useEffect(() => {
    const check = () => setToday(toLocalIsoDate(new Date()));
    const timer = setInterval(check, CHECK_INTERVAL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return today;
}

/** The same day as a `Date` (local noon), for date rules; the object stays the same until the day changes. */
export function useToday(): Date {
  const iso = useTodayIso();
  return useMemo(() => new Date(`${iso}T12:00:00`), [iso]);
}
