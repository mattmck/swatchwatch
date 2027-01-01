/**
 * Tells what is on screen that something was changed. A toast, or a save on its way, outlives the page of
 * its button, so the page that shows the thing by then has to hear of it (#1003, #1016).
 */
export interface ChangeSignal<T> {
  /**
   * Calls `listener` after every change; returns the way to stop. A change announced with the same `source`
   * is not told: a page has shown its own already.
   */
  on: (listener: (change: T) => void, source?: object) => () => void;
  notify: (change: T, source?: object) => void;
}

export function createChangeSignal<T>(): ChangeSignal<T> {
  const listeners = new Set<{ listener: (change: T) => void; source?: object }>();
  return {
    on(listener, source) {
      const entry = { listener, source };
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    notify(change, source) {
      for (const entry of [...listeners]) {
        if (!source || entry.source !== source) entry.listener(change);
      }
    },
  };
}
