import type { StoragePlace, StoragePlacesResponse } from "swatchwatch-shared";
import { createChangeSignal } from "./change-signal";

export interface StoragePlacesState {
  /** Null until they were loaded once. */
  places: StoragePlace[] | null;
  /** Polishes that live nowhere. */
  withoutPlace: number;
  loading: boolean;
  /** The last load failed. Places from before it stay. */
  failed: unknown;
}

const NOTHING: StoragePlacesState = { places: null, withoutPlace: 0, loading: false, failed: null };

/**
 * The user's places, once for every picker, filter and page (#1117). They are kept in memory only: they are
 * one person's, and `clear` drops them when somebody else signs in.
 */
export function createStoragePlacesStore(load: () => Promise<StoragePlacesResponse>) {
  const listeners = new Set<() => void>();
  let state = NOTHING;
  /** Counts what set the state, so that an older answer does not write over a newer one. */
  let version = 0;

  function set(next: StoragePlacesState) {
    state = next;
    for (const listener of [...listeners]) listener();
  }

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Ask the API. The places known so far stay on screen meanwhile. */
    async refresh(): Promise<void> {
      const mine = ++version;
      set({ ...state, loading: true });
      try {
        const { places, withoutPlace } = await load();
        if (mine === version) set({ places, withoutPlace, loading: false, failed: null });
      } catch (error) {
        if (mine === version) set({ ...state, loading: false, failed: error });
      }
    },
    /** The answer to a change, or how the page expects it to be. */
    put({ places, withoutPlace }: StoragePlacesResponse): void {
      version += 1;
      set({ places, withoutPlace, loading: false, failed: null });
    },
    clear(): void {
      version += 1;
      set(NOTHING);
    },
  };
}

export type StoragePlacesStore = ReturnType<typeof createStoragePlacesStore>;

/** Polishes were moved, or a place was renamed or deleted: rows that show a place are out of date. */
const changes = createChangeSignal<null>();
export const onPlacesChanged = (listener: () => void) => changes.on(listener);
export const notifyPlacesChanged = () => changes.notify(null);
