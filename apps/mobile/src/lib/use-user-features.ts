import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import type { UserFeatures } from "swatchwatch-shared";
import { getUserFeatures } from "@/api/client";
import { visibleEntryPoints, type EntryPoints } from "./entry-points";
import {
  createUserFeaturesStore,
  FEATURES_FOREGROUND_MS,
  FEATURES_REFRESH_MS,
  type MobileUserFeaturesState,
} from "./user-features-store";

const store = createUserFeaturesStore({ load: getUserFeatures, storage: AsyncStorage });

/** The features plus how sure they are; screens use `FeatureGate` instead. */
export function useUserFeaturesState(): MobileUserFeaturesState {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** Which user-facing features are on for the signed-in person. All off until something is known. */
export function useUserFeatures(): UserFeatures {
  return useUserFeaturesState().features;
}

/** Which links, tiles and parts of screens to show. */
export function useEntryPoints(): EntryPoints {
  const features = useUserFeatures();
  return useMemo(() => visibleEntryPoints(features), [features]);
}

/** Ask again now (a retry button). */
export const refreshUserFeatures = store.refresh;

/** Sign-out: called with the other in-memory account data, before the storage is wiped. */
export const clearUserFeatures = store.clear;

/**
 * Keeps the answer right for as long as someone is signed in: on opening, on every return to the
 * app and once a minute in front. True once the kept answer was looked for, so the tab bar is drawn once.
 */
export function useUserFeaturesLifecycle(scope: string | null): boolean {
  useEffect(() => {
    if (scope) void store.start(scope);
  }, [scope]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") store.refreshIfDue(FEATURES_FOREGROUND_MS);
    });
    const timer = setInterval(() => {
      if (AppState.currentState === "active") store.refreshIfDue(FEATURES_REFRESH_MS);
    }, FEATURES_REFRESH_MS + 50);
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, []);

  return useUserFeaturesState().restored;
}
