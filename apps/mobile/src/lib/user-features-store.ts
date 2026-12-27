/**
 * Which user-facing features the signed-in person sees (#991), as an external store for
 * `useUserFeatures`. Mobile twin of the web's `user-features-store.ts`: the last answer is kept on
 * the device per user, so the app opens right while offline and nothing flashes, and is corrected in
 * the background. Everything is off until something is known.
 */
import {
  parseUserFeatures,
  USER_FEATURES_UNKNOWN,
  type FeatureFlagsResponse,
  type UserFeatures,
  type UserFeaturesState,
} from "swatchwatch-shared";
import { cacheStorageKey, CACHE_PREFIX, type KeyValueStore } from "./api-cache";

/** Under the per-user cache prefix, so sign-out wipes it; without the cache's expiry. */
export const USER_FEATURES_KEY = "user-features";
/** While the app stays open in front. */
export const FEATURES_REFRESH_MS = 60_000;
/** Coming back to the app asks again, unless it was asked this recently. */
export const FEATURES_FOREGROUND_MS = 15_000;

export interface MobileUserFeaturesState extends UserFeaturesState {
  /** The kept answer has been looked for: what is on screen no longer waits for the storage. */
  restored: boolean;
}

export const FEATURES_SIGNED_OUT: MobileUserFeaturesState = { ...USER_FEATURES_UNKNOWN, restored: false };

type FeaturesAnswer = Pick<FeatureFlagsResponse, "features" | "featuresUnavailable">;

export function createUserFeaturesStore(options: {
  /** Asks as the signed-in person; rejects when there is no answer. */
  load: () => Promise<FeaturesAnswer>;
  storage: KeyValueStore;
  clock?: () => number;
}) {
  const clock = options.clock ?? Date.now;
  const listeners = new Set<() => void>();
  let state = FEATURES_SIGNED_OUT;
  let scope: string | null = null;
  /** Bumped by every request and account change: an older answer is dropped. */
  let generation = 0;
  let pending = false;
  let askedAt = -Infinity;

  function set(next: MobileUserFeaturesState): void {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    for (const listener of [...listeners]) listener();
  }

  async function readKept(forScope: string): Promise<UserFeatures | null> {
    try {
      return parseUserFeatures(JSON.parse((await options.storage.getItem(cacheStorageKey(forScope, USER_FEATURES_KEY))) ?? "null"));
    } catch {
      return null;
    }
  }

  /** Another account's answer is of no use to this one, and says something about that account. */
  async function forgetOthers(keepScope: string): Promise<void> {
    try {
      const mine = cacheStorageKey(keepScope, USER_FEATURES_KEY);
      const keys = await options.storage.getAllKeys();
      const others = keys.filter((key) => key.startsWith(CACHE_PREFIX) && key.endsWith(`:${USER_FEATURES_KEY}`) && key !== mine);
      await Promise.all(others.map((key) => options.storage.removeItem(key)));
    } catch {
      // Never read under this account anyway.
    }
  }

  async function ask(): Promise<void> {
    const forScope = scope;
    if (forScope === null) return;
    const request = ++generation;
    pending = true;
    askedAt = clock();
    const answer = await options.load().catch(() => null);
    if (request !== generation) return;
    pending = false;

    const features = parseUserFeatures(answer?.features);
    if (features && !answer?.featuresUnavailable) {
      set({ features, answered: true, known: true, failed: false, restored: true });
      await options.storage.setItem(cacheStorageKey(forScope, USER_FEATURES_KEY), JSON.stringify(features)).catch(() => undefined);
      return;
    }
    // No real answer. What was known stays; with nothing known, use what the server could say.
    if (state.answered) return;
    set({ ...state, features: state.known ? state.features : (features ?? state.features), failed: true });
  }

  return {
    get: () => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Someone is signed in: their kept answer first, then the server's. */
    async start(nextScope: string): Promise<void> {
      if (nextScope === scope) return;
      scope = nextScope;
      const started = ++generation;
      pending = false;
      set(FEATURES_SIGNED_OUT);
      const kept = await readKept(nextScope);
      if (started !== generation) return;
      set({ ...FEATURES_SIGNED_OUT, restored: true, ...(kept && { features: kept, known: true }) });
      void forgetOthers(nextScope);
      await ask();
    },
    /** Signed out: forget the answer, and any still on its way. The kept copy goes with the API cache. */
    clear(): void {
      scope = null;
      generation += 1;
      pending = false;
      askedAt = -Infinity;
      set(FEATURES_SIGNED_OUT);
    },
    /** Someone asked for it ("Try again"): show that it is being tried. */
    refresh(): Promise<void> {
      if (!state.known) set({ ...state, failed: false });
      return ask();
    },
    refreshIfDue(minAgeMs: number): void {
      if (!state.restored || pending || clock() - askedAt < minAgeMs) return;
      void ask();
    },
  };
}
