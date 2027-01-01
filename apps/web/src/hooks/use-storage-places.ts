"use client";

import { useEffect, useSyncExternalStore } from "react";
import { storagePlaces } from "@/lib/storage-places";
import type { StoragePlacesState } from "@/lib/storage-places-store";
import { useUserFeatures } from "@/lib/use-user-features";

const serverState: StoragePlacesState = { places: null, withoutPlace: 0, loading: false, failed: null };

/**
 * The user's places while the feature is on and `wanted`; asked for again each time something starts to
 * want them, with the ones known so far on screen meanwhile. Nothing is requested while the feature is off.
 */
export function useStoragePlaces(wanted = true): StoragePlacesState & { retry: () => void } {
  const on = useUserFeatures().storagePlaces && wanted;
  const state = useSyncExternalStore(storagePlaces.subscribe, storagePlaces.get, () => serverState);
  useEffect(() => {
    if (on) void storagePlaces.refresh();
  }, [on]);
  return { ...state, retry: () => void storagePlaces.refresh() };
}
