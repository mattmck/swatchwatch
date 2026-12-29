import type { StoragePlaceRef } from "swatchwatch-shared";
import { toast } from "sonner";
import { safeSessionStorage } from "./add-guard";
import { storagePlaces } from "./storage-places";
import { storagePlaceProblem } from "./storage-places-api";
import { currentUserFeatures } from "./use-user-features";

/** Holds a place's name, so it goes when somebody else signs in (`device-account.ts`). */
export const RUN_PLACE_KEY = "swatchwatch:run-place";

type RunPlaceStorage = Pick<Storage, "getItem" | "setItem">;

/**
 * "Putting these in: Bin 3" (#1117): where Rapid Add puts the bottles it adds, kept while the tab is open, also
 * through a reload. It only ever says where a new bottle goes: the server never moves a polish the user has.
 */
export function createRunPlace(storage: () => RunPlaceStorage | null | undefined, enabled: () => boolean) {
  const listeners = new Set<() => void>();
  let place: StoragePlaceRef | null | undefined;

  function read(): StoragePlaceRef | null {
    if (place !== undefined) return place;
    try {
      const stored = JSON.parse(storage()?.getItem(RUN_PLACE_KEY) ?? "null") as Partial<StoragePlaceRef> | null;
      place = typeof stored?.id === "string" && typeof stored.name === "string" ? { id: stored.id, name: stored.name } : null;
    } catch {
      place = null;
    }
    return place;
  }

  function set(next: StoragePlaceRef | null) {
    place = next && { id: next.id, name: next.name };
    try {
      storage()?.setItem(RUN_PLACE_KEY, JSON.stringify(place));
    } catch {
      // Blocked storage: the copy in memory covers this page.
    }
    for (const listener of [...listeners]) listener();
  }

  /** Null while the feature is off: then nothing is put anywhere. */
  const get = () => (enabled() ? read() : null);

  return {
    get,
    set,
    clear: () => set(null),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /**
     * Runs a save with the place of the run, or with nothing at all when there is none, as before there were
     * places. `to`: the place the run had when the bottle was scanned, for one that waited (`ShelfEntry.place`).
     * When the place was deleted meanwhile the server saves nothing: the bottle is then saved without a
     * place, and `onGone` tells the user.
     */
    async save<T>(
      run: (body: { storagePlaceId?: string }) => Promise<T>,
      { to = get(), onGone = tellGone }: { to?: StoragePlaceRef | null; onGone?: (name: string, wasCurrent: boolean) => void } = {}
    ): Promise<T> {
      const current = enabled() ? to : null;
      if (!current) return run({});
      try {
        return await run({ storagePlaceId: current.id });
      } catch (error) {
        if (storagePlaceProblem(error)?.code !== "place_not_found") throw error;
        const wasCurrent = read()?.id === current.id;
        if (wasCurrent) set(null);
        onGone(current.name, wasCurrent);
        return run({});
      }
    },
  };
}

function tellGone(name: string, wasCurrent: boolean) {
  void storagePlaces.refresh();
  toast(`${name} is not there any more`, {
    description: wasCurrent ? "New bottles go in no place until you choose another one." : "This bottle goes in no place.",
  });
}

export const runPlace = createRunPlace(safeSessionStorage, () => currentUserFeatures().storagePlaces);
