import { safeSessionStorage } from "./add-guard";

/** An id of the user's own, so it goes when somebody else signs in (`device-account.ts`). */
export const LAST_USED_PLACE_KEY = "swatchwatch:last-used-place";

type LastUsedStorage = Pick<Storage, "getItem" | "setItem">;

/** The place something was put in last, in this tab: the picker offers it first (#1134). Only its id is kept. */
export function createLastUsedPlace(storage: () => LastUsedStorage | null | undefined) {
  let last: string | null | undefined;
  return {
    get(): string | null {
      if (last !== undefined) return last;
      try {
        last = storage()?.getItem(LAST_USED_PLACE_KEY) || null;
      } catch {
        last = null;
      }
      return last;
    },
    set(id: string): void {
      last = id;
      try {
        storage()?.setItem(LAST_USED_PLACE_KEY, id);
      } catch {
        // Blocked storage: the copy in memory covers this page.
      }
    },
    clear(): void {
      last = null;
      try {
        storage()?.setItem(LAST_USED_PLACE_KEY, "");
      } catch {
        // Blocked storage holds nothing.
      }
    },
  };
}

export const lastUsedPlace = createLastUsedPlace(safeSessionStorage);
