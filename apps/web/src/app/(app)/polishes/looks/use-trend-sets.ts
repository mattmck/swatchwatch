"use client";

import { useEffect, useMemo, useState } from "react";
import { areSeasonsStale, writtenTrendSets, type Hemisphere, type TrendSet } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { useToday } from "@/hooks/use-today-iso";
import { getComputedTrendSets } from "@/lib/api";
import { readHemisphere, writeHemisphere } from "@/lib/looks-hemisphere";
import { safeLocalStorage } from "@/lib/sticky-hints-store";

/**
 * The sets of "Trending now": the written ones for today and this hemisphere, which need no request,
 * then the ones the API computes from new arrivals. `active` false asks for nothing.
 */
export function useTrendSets(active: boolean) {
  const today = useToday();
  const [hemisphere, setHemisphere] = useState<Hemisphere>(() =>
    readHemisphere(safeLocalStorage(), Intl.DateTimeFormat().resolvedOptions().timeZone)
  );
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<{ tick: number; sets: TrendSet[] | null } | null>(null);
  const loaded = answer?.sets != null;

  useEffect(() => {
    if (!active || loaded) return;
    let cancelled = false;
    getComputedTrendSets().then(
      (sets) => !cancelled && setAnswer({ tick, sets }),
      () => !cancelled && setAnswer({ tick, sets: null })
    );
    return () => {
      cancelled = true;
    };
  }, [active, loaded, tick]);

  const computed = answer?.sets;
  const sets = useMemo(() => [...writtenTrendSets(today, hemisphere), ...(computed ?? [])], [today, hemisphere, computed]);
  const status: "loading" | "ready" | "error" = loaded ? "ready" : answer?.tick === tick ? "error" : "loading";

  function chooseHemisphere(next: Hemisphere) {
    writeHemisphere(safeLocalStorage(), next);
    setHemisphere(next);
  }

  return { sets, status, retry, hemisphere, chooseHemisphere, seasonsStale: areSeasonsStale(today) };
}
