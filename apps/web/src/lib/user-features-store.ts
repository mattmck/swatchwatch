/**
 * Which user-facing features this person sees (#969), as an external store for `useUserFeatures`.
 * The last answer is kept in localStorage, so the navigation draws at once and nothing flashes;
 * while a page that uses it is open and visible it is asked again every `FEATURES_REFRESH_MS`.
 */
import {
  allUserFeatures,
  parseUserFeatures,
  type FeatureFlagsResponse,
  type UserFeatureName,
  type UserFeatures,
} from "swatchwatch-shared";

export const USER_FEATURES_STORAGE_KEY = "swatchwatch:user-features";
/** With the API's own 10 s of memory (`FEATURE_ROWS_TTL_MS`), a change is live within 30 s. */
export const FEATURES_REFRESH_MS = 15_000;
/** Long enough for a server that is still starting. An answer that comes later is ignored. */
export const FEATURES_TIMEOUT_MS = 30_000;

export interface UserFeaturesState {
  /** Every feature is off until something is known. */
  features: UserFeatures;
  /** The server has answered since this page was loaded. */
  answered: boolean;
  /** There is an answer to go by: the server's, or the one kept from last time. */
  known: boolean;
  /** Asked, and no answer came yet. False again once one has. */
  failed: boolean;
}

export const FEATURES_UNKNOWN: UserFeaturesState = {
  features: allUserFeatures(false),
  answered: false,
  known: false,
  failed: false,
};

type FeaturesAnswer = Pick<FeatureFlagsResponse, "features" | "featuresUnavailable">;

export interface UserFeaturesStore {
  get: () => UserFeaturesState;
  /** Keeps the answer fresh for as long as anyone is subscribed. */
  subscribe: (listener: () => void) => () => void;
  /** Someone asked for it: ask now; answers still on their way are dropped. */
  refresh: () => Promise<void>;
}

export function createUserFeaturesStore(options: {
  /** `interactive` only when a person asked; the timer may never lead to the sign-in page. */
  load: (options: { interactive: boolean }) => Promise<FeaturesAnswer>;
  storage: () => Pick<Storage, "getItem" | "setItem"> | null;
  /** Null outside a browser. */
  page: () => Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> | null;
}): UserFeaturesStore {
  const listeners = new Set<() => void>();
  let state: UserFeaturesState | null = null;
  let requestNumber = 0;
  let pending = false;
  let askedAt = -Infinity;
  let stop: (() => void) | null = null;

  function readStored(): UserFeaturesState {
    try {
      const features = parseUserFeatures(JSON.parse(options.storage()?.getItem(USER_FEATURES_STORAGE_KEY) ?? "null"));
      return features ? { ...FEATURES_UNKNOWN, features, known: true } : FEATURES_UNKNOWN;
    } catch {
      return FEATURES_UNKNOWN;
    }
  }

  const get = () => (state ??= readStored());

  function set(next: UserFeaturesState): void {
    if (JSON.stringify(next) === JSON.stringify(get())) return;
    state = next;
    for (const listener of [...listeners]) listener();
  }

  function keep(features: UserFeatures): void {
    try {
      options.storage()?.setItem(USER_FEATURES_STORAGE_KEY, JSON.stringify(features));
    } catch {
      // Blocked or full storage: the next page load asks before it shows anything.
    }
  }

  async function ask(interactive: boolean): Promise<void> {
    const request = ++requestNumber;
    pending = true;
    askedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = await Promise.race([
      options.load({ interactive }).catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), FEATURES_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
    if (request !== requestNumber) return;
    pending = false;

    const features = parseUserFeatures(answer?.features);
    if (features && !answer?.featuresUnavailable) {
      keep(features);
      set({ features, answered: true, known: true, failed: false });
      return;
    }
    // No real answer. What was known stays; with nothing known, use what the server could say.
    const current = get();
    if (current.answered) return;
    set({ ...current, features: current.known ? current.features : (features ?? current.features), failed: true });
  }

  function refreshIfDue(): void {
    // A page opened in a background tab still asks once, so that it is ready when it is looked at.
    if (pending || (get().answered && options.page()?.visibilityState === "hidden")) return;
    if (Date.now() - askedAt >= FEATURES_REFRESH_MS) void ask(false);
  }

  function start(): () => void {
    const page = options.page();
    // A little over the interval, so that a tick is never just too early and skipped.
    const timer = setInterval(refreshIfDue, FEATURES_REFRESH_MS + 50);
    page?.addEventListener("visibilitychange", refreshIfDue);
    refreshIfDue();
    return () => {
      clearInterval(timer);
      page?.removeEventListener("visibilitychange", refreshIfDue);
    };
  }

  return {
    get,
    refresh() {
      // Someone pressed "Try again": show that it is being tried.
      if (!get().known) set({ ...get(), failed: false });
      return ask(true);
    },
    subscribe(listener) {
      listeners.add(listener);
      stop ??= start();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        stop?.();
        stop = null;
      };
    },
  };
}

/** What a feature's own page shows. "Not available" is only said once that is known. */
export function featureGateView(state: UserFeaturesState, name: UserFeatureName): "open" | "closed" | "loading" | "failed" {
  if (state.features[name]) return "open";
  if (state.answered) return "closed";
  if (state.failed) return state.known ? "closed" : "failed";
  return "loading";
}

/**
 * `/polishes/new` is also where a polish is edited (`id`) and where Rapid Add sends a bottle it
 * could not match, with what it read. Neither depends on the "Add by hand" feature.
 */
export function manualFormAlwaysOpen(params: Pick<URLSearchParams, "has">): boolean {
  return ["id", "capture", "barcode", "brand", "name"].some((key) => params.has(key));
}
