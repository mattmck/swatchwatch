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
 * Runs the catalog requests that fill the looks' gaps, each once for as long as the page is open: another
 * tab, or going back to a set, asks for nothing it already has. A request for looks no longer shown is
 * cancelled. A failed one is kept as failed, not as "no polishes": the page says so and offers `retry`.
 */
export function useLookFill(queries: readonly LookFillQuery[]) {
  const [entries, setEntries] = useState<Readonly<Record<string, Entry>>>({});
  /**
   * Every key asked for and not given up, with its request until that is answered. A ref beside `entries`, because an
   * answer reaches `entries` only with the next render, and another one landing before that would find
   * the key in neither and ask for it again.
   */
  const asked = useRef(new Map<string, AbortController | "ready" | "failed">());

  useEffect(() => {
    const wanted = new Set(queries.map((query) => query.key));
    for (const [key, request] of asked.current) {
      if (typeof request === "string" || wanted.has(key)) continue;
      request.abort();
      asked.current.delete(key);
    }
    for (const { key, filters } of queries) {
      if (asked.current.has(key)) continue;
      const request = new AbortController();
      asked.current.set(key, request);
      listPolishes(filters, { signal: request.signal })
        .then((response): Entry => ({ rows: response.polishes }))
        .catch((): Entry => "failed")
        .then((entry) => {
          if (request.signal.aborted) return;
          asked.current.set(key, entry === "failed" ? "failed" : "ready");
          setEntries((current) => ({ ...current, [key]: entry }));
        });
    }
  }, [queries, entries]);

  useEffect(() => {
    const requests = asked.current;
    return () => {
      for (const request of requests.values()) if (typeof request !== "string") request.abort();
      requests.clear();
    };
  }, []);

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
    for (const [key, request] of asked.current) if (request === "failed") asked.current.delete(key);
    setEntries((current) => Object.fromEntries(Object.entries(current).filter(([, entry]) => entry !== "failed")));
  }, []);

  useEffect(() => {
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [retry]);

  return { read, retry };
}
