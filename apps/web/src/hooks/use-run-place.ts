"use client";

import { useSyncExternalStore } from "react";
import type { StoragePlaceRef } from "swatchwatch-shared";
import { runPlace } from "@/lib/run-place";
import { useUserFeatures } from "@/lib/use-user-features";

const nowhere = () => null;

/** Where Rapid Add puts new bottles; null for no place, and while the feature is off. */
export function useRunPlace(): StoragePlaceRef | null {
  const { storagePlaces } = useUserFeatures();
  const place = useSyncExternalStore(runPlace.subscribe, runPlace.get, nowhere);
  return storagePlaces ? place : null;
}
