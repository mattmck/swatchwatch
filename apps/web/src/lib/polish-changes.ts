import type { Polish } from "swatchwatch-shared";

/**
 * Tells the page on screen that a polish was changed from a toast, as `mani-changes.ts` does for
 * manis. A toast outlives the page of its button: a polish added in Photo Match can be undone on the
 * polish's own page, or on a new visit to Photo Match, whose row would go on saying "Owned" (#1016).
 */
const listeners = new Set<(polish: Polish) => void>();

/** Calls `listener` with the polish as it is after every such change; returns the way to stop. */
export function onPolishChanged(listener: (polish: Polish) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyPolishChanged(polish: Polish): void {
  for (const listener of [...listeners]) listener(polish);
}
