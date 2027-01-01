"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { maniErrorMessage } from "@/lib/mani-log";

export interface Refreshable<T> {
  /** What the last successful load answered; stays while it refreshes and when a refresh fails. */
  data: T | null;
  /** Why the last load failed; null after a successful one. */
  error: string | null;
  busy: boolean;
  /** Load again, e.g. after a write or from "Try again". */
  refresh: () => void;
  /** Change the data on screen, for a write whose outcome is already known. */
  update: (change: (data: T) => T) => void;
}

interface State<T> {
  /** The `load` this state belongs to: what another one answered is never shown. */
  source: () => Promise<T>;
  data: T | null;
  error: string | null;
  busy: boolean;
}

/**
 * Loads data and keeps it on screen through later refreshes. `load` must be memoized: a new one means
 * other data (another month, another filter), which starts from nothing. Only the newest request
 * counts, so a slow earlier answer cannot replace a later one. `revision` loads again when it changes.
 */
export function useRefreshable<T>(load: () => Promise<T>, failureText: string, revision?: unknown): Refreshable<T> {
  const starting = useCallback((): State<T> => ({ source: load, data: null, error: null, busy: true }), [load]);
  const [state, setState] = useState<State<T>>(starting);
  const newest = useRef(0);

  const run = useCallback(() => {
    const request = ++newest.current;
    const settle = (change: (current: State<T>) => State<T>) => {
      if (request === newest.current) setState((current) => change(current.source === load ? current : starting()));
    };
    load().then(
      (data) => settle(() => ({ source: load, data, error: null, busy: false })),
      (error: unknown) => settle((current) => ({ ...current, error: maniErrorMessage(error, failureText), busy: false }))
    );
  }, [load, starting, failureText]);

  useEffect(() => {
    run();
    return () => {
      newest.current += 1;
    };
  }, [run, revision]);

  const refresh = useCallback(() => {
    setState((current) => (current.source === load ? { ...current, busy: true } : starting()));
    run();
  }, [run, load, starting]);

  const update = useCallback(
    (change: (data: T) => T) =>
      setState((current) =>
        current.source === load && current.data !== null ? { ...current, data: change(current.data) } : current
      ),
    [load]
  );

  const { data, error, busy } = state.source === load ? state : starting();
  return { data, error, busy, refresh, update };
}
