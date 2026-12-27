"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { LookFillQuery, Polish } from "swatchwatch-shared";
import { listPolishes } from "@/lib/api";

type Entry = { rows: Polish[] } | "failed";

export interface LookFill {
  /** Every request has been answered or has failed. */
  settled: boolean;
  failed: boolean;
  /** Rows of these requests, each polish once. */
  rows: Polish[];
}

/**
 * Runs the catalog requests that fill the looks' gaps, each once per visit. A failed one is kept as
 * failed, not as "no polishes": the page says so and offers `retry`.
 */
export function useLookFill(queries: readonly LookFillQuery[]) {
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    for (const { key, filters } of queries) {
      if (key in entries || inFlight.current.has(key)) continue;
      inFlight.current.add(key);
      listPolishes(filters)
        .then((response): Entry => ({ rows: response.polishes }))
        .catch((): Entry => "failed")
        .then((entry) => {
          inFlight.current.delete(key);
          setEntries((current) => ({ ...current, [key]: entry }));
        });
    }
  }, [queries, entries]);

  const read = useCallback(
    (wanted: readonly LookFillQuery[]): LookFill => {
      const found = wanted.map((q) => entries[q.key]);
      const byId = new Map<string, Polish>();
      for (const entry of found) if (entry && entry !== "failed") for (const row of entry.rows) byId.set(row.id, row);
      return { settled: found.every(Boolean), failed: found.includes("failed"), rows: [...byId.values()] };
    },
    [entries]
  );

  const retry = useCallback(() => {
    setEntries((current) => Object.fromEntries(Object.entries(current).filter(([, entry]) => entry !== "failed")));
  }, []);

  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);

  return { read, retry };
}
