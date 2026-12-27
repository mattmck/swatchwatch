/**
 * What both apps do with the user-facing features (#969, #991). Each app has its own store (the web
 * keeps the answer in localStorage, mobile in AsyncStorage); what an answer means is decided here.
 */
import { allUserFeatures, type UserFeatureName, type UserFeatures } from "./types/feature-flags";

export interface UserFeaturesState {
  /** Every feature is off until something is known. */
  features: UserFeatures;
  /** The server has answered since the app was opened. */
  answered: boolean;
  /** There is an answer to go by: the server's, or the one kept from last time. */
  known: boolean;
  /** Asked, and no answer came yet. False again once one has. */
  failed: boolean;
}

export const USER_FEATURES_UNKNOWN: UserFeaturesState = {
  features: allUserFeatures(false),
  answered: false,
  known: false,
  failed: false,
};

export type FeatureGateView = "open" | "closed" | "loading" | "failed";

/** What a feature's own screen shows. "Not available" is only said once that is known. */
export function featureGateView(state: UserFeaturesState, name: UserFeatureName): FeatureGateView {
  if (state.features[name]) return "open";
  if (state.answered) return "closed";
  if (state.failed) return state.known ? "closed" : "failed";
  return "loading";
}

/** What a full getting-started checklist says now works, naming only the features that are on. */
export function collectionReadyText({ stats, gapMap }: Pick<UserFeatures, "stats" | "gapMap">): string {
  const ready = [...(stats ? ["stats"] : []), ...(gapMap ? ["the gap map"] : [])];
  const text = `${(ready.length > 0 ? ready : ["color search"]).join(", ")} and Pick for me now have enough to work with.`;
  return text[0].toUpperCase() + text.slice(1);
}
