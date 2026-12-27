/**
 * Tells what is on screen that a mani was logged or undone with a one-tap button. The Undo sits in a
 * toast, which outlives the page of its button: a mani logged on a polish page can be undone on the
 * dashboard, whose numbers then change too (#1003).
 */
const listeners = new Set<() => void>();

/** Calls `listener` after every one-tap log and undo; returns the way to stop. */
export function onManisChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyManisChanged(): void {
  for (const listener of [...listeners]) listener();
}
