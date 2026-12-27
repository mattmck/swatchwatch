import type { ManicureWearStat } from "swatchwatch-shared";

/**
 * Tells what is on screen that a mani was logged, undone, deleted or put back outside a form. The Undo
 * sits in a toast, which outlives the page of its button: a mani logged on a polish page can be undone
 * on the dashboard, whose numbers then change too (#1003).
 */
type Listener = (wearStats: readonly ManicureWearStat[] | null) => void;

const listeners = new Set<Listener>();

/** Calls `listener` after every such change; returns the way to stop. */
export function onManisChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** `wearStats`: what the write answered with; null when nobody knows, so a page has to ask. */
export function notifyManisChanged(wearStats: readonly ManicureWearStat[] | null = null): void {
  for (const listener of [...listeners]) listener(wearStats);
}
