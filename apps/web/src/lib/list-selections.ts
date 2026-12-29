/** What is ticked in select mode, kept per list while the tab is open (`hooks/use-list-selection.ts`). */
export const LIST_SELECTIONS_KEY = "swatchwatch:list-selections";

/** A list's name here: the polishes with these statuses, at this place if any. */
export const selectionListKey = (statuses: readonly string[], place = "") => `${statuses.join(",")}|${place}`;

type SelectionStorage = Pick<Storage, "getItem" | "setItem">;

interface Stored {
  /** Whose polishes these are: another tab can sign in as somebody else, and this one then only reloads. */
  account: string | null;
  lists: Record<string, string[]>;
}

const isIds = (value: unknown): value is string[] => Array.isArray(value) && value.every((id) => typeof id === "string");

/** Without storage (blocked, or full) nothing is kept, and select mode works all the same. */
export function createListSelections(storage: () => SelectionStorage | null | undefined, account: () => string | null) {
  function lists(): Record<string, string[]> {
    try {
      const stored = JSON.parse(storage()?.getItem(LIST_SELECTIONS_KEY) ?? "null") as Partial<Stored> | null;
      if (!stored?.lists || typeof stored.lists !== "object" || stored.account !== account()) return {};
      return Object.fromEntries(Object.entries(stored.lists).filter(([, ids]) => isIds(ids) && ids.length > 0));
    } catch {
      return {};
    }
  }

  return {
    /** The ids ticked on this list, in the order they were; empty when it was left with none. */
    read: (list: string): string[] => lists()[list] ?? [],
    write(list: string, ids: readonly string[]): void {
      const next = lists();
      if (ids.length > 0) next[list] = [...ids];
      else delete next[list];
      try {
        const stored: Stored | null = Object.keys(next).length === 0 ? null : { account: account(), lists: next };
        storage()?.setItem(LIST_SELECTIONS_KEY, JSON.stringify(stored));
      } catch {
        // What is ticked now stays on the page.
      }
    },
  };
}
