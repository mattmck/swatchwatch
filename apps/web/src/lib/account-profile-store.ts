/**
 * The signed-in account's stored profile for this page load, so the sidebar and account menu show
 * the stored name (#701). A change of account reloads the page, so nothing carries over.
 */
import type { AccountProfile } from "swatchwatch-shared";

let current: AccountProfile | null = null;
const listeners = new Set<() => void>();

export const accountProfileStore = {
  get: () => current,
  set(profile: AccountProfile): void {
    current = profile;
    for (const listener of listeners) listener();
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
