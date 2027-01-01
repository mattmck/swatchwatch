/**
 * "The collection changed" signal for screens that stay mounted (the tabs, and whatever is under a
 * pushed screen). It is sent for every write by the API client (`lib/collection-writes.ts`), never
 * by a screen; a screen that shows collection data listens with `useRefreshOnCollectionChange`.
 */
import type { Polish } from "swatchwatch-shared";

export interface CollectionChange {
  /** The mani log changed too (a mani write also changes wear and tried state). */
  manis: boolean;
  /** The polish as the server answered it, when the write was about one. */
  polish?: Polish;
}

type Listener = (change: CollectionChange) => void;

const listeners = new Set<Listener>();

/** Subscribe; returns the unsubscribe function (use as an effect cleanup). */
export function onCollectionChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyCollectionChanged(change: CollectionChange): void {
  for (const listener of [...listeners]) {
    try {
      listener(change);
    } catch {
      // One failing screen must not stop the others from refreshing.
    }
  }
}

/**
 * When a mounted screen refetches after a change: at once while it is in front, else once when it
 * comes back, however many writes there were (a run of Rapid Adds loads the collection once).
 */
export function createRefreshGate() {
  let focused = false;
  let stale = false;
  return {
    focus(refresh: () => void): void {
      focused = true;
      if (!stale) return;
      stale = false;
      refresh();
    },
    blur(): void {
      focused = false;
    },
    changed(refresh: () => void): void {
      if (focused) refresh();
      else stale = true;
    },
    /** For a screen that takes care of its own writes: only a change made behind it counts. */
    changedBehind(): void {
      if (!focused) stale = true;
    },
  };
}
