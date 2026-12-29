"use client";

import { useSyncExternalStore } from "react";
import type { UserFeatures } from "swatchwatch-shared";
import { safeLocalStorage } from "@/lib/sticky-hints-store";
import { askSignedInFlags } from "@/lib/use-feature-flags";
import { createUserFeaturesStore, FEATURES_UNKNOWN, type UserFeaturesState } from "@/lib/user-features-store";

const store = createUserFeaturesStore({
  load: askSignedInFlags,
  storage: safeLocalStorage,
  page: () => (typeof document === "undefined" ? null : document),
});

const serverState = () => FEATURES_UNKNOWN;

/** The features plus how sure they are; pages use `FeatureGate` instead. */
export function useUserFeaturesState(): UserFeaturesState {
  return useSyncExternalStore(store.subscribe, store.get, serverState);
}

/** Which user-facing features to show, link to and mention (#969). All off until something is known. */
export function useUserFeatures(): UserFeatures {
  return useUserFeaturesState().features;
}

/** The same outside a component, e.g. for a save on its way. */
export const currentUserFeatures = (): UserFeatures => store.get().features;

/** Ask again now: a retry button, or the admin page after a change. */
export const refreshUserFeatures = store.refresh;
