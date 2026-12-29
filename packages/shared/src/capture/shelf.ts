/**
 * What the Rapid Add shelves of both apps have in common (#426, #1088). The web's shelf also holds bottles that wait for an
 * answer (inventory mode), so each app has its own entries and reducer: `apps/web/src/lib/rapid-add-shelf.ts`,
 * `apps/mobile/src/lib/shelf.ts`.
 */

/** What the user did with an entry from Rapid Add (the verdict card or the shelf). */
export type ShelfActed = "added" | "wishlisted" | "bought_another";

/** The most entries kept. */
export const SHELF_MAX_ENTRIES = 100;

/** `gtin:<code>` for barcode scans, `capture:<id>` otherwise; null when there is nothing to know the bottle by. */
export function shelfEntryKey(input: { gtin?: string | null; captureId?: string | null }): string | null {
  if (input.gtin) return `gtin:${input.gtin}`;
  if (input.captureId) return `capture:${input.captureId}`;
  return null;
}

/** Where an entry stands now, after any action: an added entry counts as owned, a wishlisted one as wishlist. */
export function shelfStatus<V extends string>(entry: { verdict: V; acted?: ShelfActed }): V | "owned" | "wishlist" {
  if (entry.acted === "added" || entry.acted === "bought_another") return "owned";
  if (entry.acted === "wishlisted") return "wishlist";
  return entry.verdict;
}

/** `state` with the entry of `key` updated; `state` itself when it has none. */
export function withShelfEntry<E extends { key: string }, S extends { entries: E[] }>(state: S, key: string, update: (entry: E) => E): S {
  const index = state.entries.findIndex((entry) => entry.key === key);
  if (index < 0) return state;
  const entries = state.entries.slice();
  entries[index] = update(entries[index]);
  return { ...state, entries };
}

/** "just now", "2 min ago", "1 h ago". */
export function formatShelfAge(then: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.round(minutes / 60)} h ago`;
}
