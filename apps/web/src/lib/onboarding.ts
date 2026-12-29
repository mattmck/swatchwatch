/**
 * First-run "Getting started" checklist. The rules (progress, state, visibility) live in
 * `swatchwatch-shared` (`packages/shared/src/onboarding.ts`) so the mobile app uses the same
 * ones; this file re-exports them and adds the web routes and `/polishes` helpers. The
 * component is `components/getting-started.tsx`.
 */
import {
  GETTING_STARTED_STEPS as SHARED_STEPS,
  type GettingStartedStepId,
  type UserFeatures,
} from "swatchwatch-shared";
import { hasActiveFilters, statusPresetFor, type PolishesListState } from "./polish-list-url";

export {
  ONBOARDING_GOAL,
  ONBOARDING_SHOW_BELOW,
  dismissGettingStarted,
  gettingStartedStorageKey,
  gettingStartedView,
  markGettingStartedStarted,
  markStepVisited,
  onboardingProgress,
  parseGettingStartedState,
  serializeGettingStartedState,
  type GettingStartedState,
  type GettingStartedStepId,
  type GettingStartedView,
  type OnboardingProgress,
} from "swatchwatch-shared";

/** `/polishes` lists every polish by default; `focus=search` focuses the search box on load. */
export const CATALOG_SEARCH_HREF = "/polishes?focus=search";

export interface GettingStartedStep {
  id: GettingStartedStepId;
  href: string;
}

const WEB_STEP_HREFS: Record<GettingStartedStepId, string> = {
  import: "/polishes/import",
  scan: "/rapid-add",
  search: CATALOG_SEARCH_HREF,
};

/** On the web, scanning a bottle leads: it is the main way a collection gets in on a phone. */
const WEB_FIRST_STEP: GettingStartedStepId = "scan";

/** The three ways in: scanning first, then the rest in the shared order. */
export const GETTING_STARTED_STEPS: readonly GettingStartedStep[] = [
  ...SHARED_STEPS.filter((step) => step.id === WEB_FIRST_STEP),
  ...SHARED_STEPS.filter((step) => step.id !== WEB_FIRST_STEP),
].map((step) => ({
  id: step.id,
  href: WEB_STEP_HREFS[step.id],
}));

/** `/polishes?focus=search` (from the checklist and empty states) focuses the search box. */
export function shouldFocusSearch(params: Pick<URLSearchParams, "get">): boolean {
  return params.get("focus") === "search";
}

/** Which `/polishes` empty state fits the current filters. */
export type PolishesEmptyStateKind = "collection" | "wishlist" | "status" | "filtered" | "place" | "catalog";

export function polishesEmptyStateKind(
  state: Pick<PolishesListState, "search" | "statuses" | "untried" | "toneFilter" | "finishFilter" | "familyFilter"> &
    Partial<Pick<PolishesListState, "categoryFilter" | "placeFilter">>
): PolishesEmptyStateKind {
  // Nothing but the place narrows the list: the place itself is empty.
  if (state.placeFilter && !hasActiveFilters({ ...state, statuses: [], placeFilter: "" })) return "place";
  // Any filter besides the status presets (search, untried, tone, finish, color family, category).
  if (hasActiveFilters({ ...state, statuses: [] })) return "filtered";
  const preset = statusPresetFor(state.statuses);
  if (preset === "collection") return "collection";
  if (preset === "wishlist") return "wishlist";
  if (preset === "custom") return "status";
  return "catalog";
}

/**
 * Whether that empty state has its own Import button (`PolishesEmptyState`). The page header then
 * leaves its Import button out, so the page shows one (#638).
 */
export function emptyStateOffersImport(kind: PolishesEmptyStateKind): boolean {
  return kind === "collection";
}

/** What a full checklist says now works, naming only the features that are on (#969). */
export function collectionReadyText({ stats, gapMap }: Pick<UserFeatures, "stats" | "gapMap">): string {
  const ready = [...(stats ? ["stats"] : []), ...(gapMap ? ["the gap map"] : [])];
  const text = `${(ready.length > 0 ? ready : ["color search"]).join(", ")} and Pick for me now have enough to work with.`;
  return text[0].toUpperCase() + text.slice(1);
}
