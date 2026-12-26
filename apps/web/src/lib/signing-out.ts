/**
 * What the page says from the tap on "Sign out" until the browser has left it. The redirect can take
 * seconds, and without this the page looked as if nothing had happened.
 */
let message: string | null = null;
const listeners = new Set<() => void>();

export const signingOut = {
  /** The words to show, or null when nobody is signing out. */
  get: (): string | null => message,
  start(words = "Signing you out…"): void {
    // Kept if already set: the account page says that the account was deleted.
    message ??= words;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
