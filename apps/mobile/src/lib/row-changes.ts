/**
 * An answer describes the collection as it was when it was asked for. When a row changes while the
 * answer is on its way (coming back to a list refreshes it, and Add can be tapped meanwhile), that
 * answer is older than the row and would offer Add again. So what changed since a request was sent
 * is put into its answer.
 */
import { useState } from "react";
import type { Polish } from "swatchwatch-shared";

export type ApplyChange = (id: string, polish: Polish) => void;

export function createRowChanges(apply: ApplyChange) {
  /** What changed since each request that has no answer yet was sent. */
  const waiting = new Set<Map<string, Polish>>();
  return {
    /** The polish is this now: every change to the rows goes through here. */
    replace(id: string, polish: Polish): void {
      for (const since of waiting) since.set(id, polish);
      apply(id, polish);
    },
    /**
     * Show what `request` (sent just now) answers, with the changes made since. Rejects as it does.
     * `show` returns false when a newer request took over: its changes are then not put back either.
     */
    async load<T>(request: Promise<T>, show: (answer: T) => void | false): Promise<void> {
      const since = new Map<string, Polish>();
      waiting.add(since);
      try {
        if (show(await request) === false) return;
        since.forEach((polish, id) => apply(id, polish));
      } finally {
        waiting.delete(since);
      }
    },
  };
}

/** `apply` puts one polish into the screen's rows; it must be stable (state setters only). */
export function useRowChanges(apply: ApplyChange) {
  const [changes] = useState(() => createRowChanges(apply));
  return changes;
}
