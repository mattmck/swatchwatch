/**
 * Persisted API cache for stale-while-revalidate: a screen shows the last saved response
 * immediately (so the Collection opens instantly, also with a bad connection), then replaces it
 * with the fresh one. Entries are scoped by user id, expire after `MAX_AGE_MS` (unless read with
 * `keep`), and are wiped on sign-out. Only small, first-page style payloads should go here.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
  getAllKeys(): Promise<readonly string[]>;
}

export interface CacheEntry<T> {
  data: T;
  /** Epoch ms when it was saved. */
  savedAt: number;
}

/** Every key the app keeps per user starts with this; sign-out removes them all. */
export const CACHE_PREFIX = "swatchwatch.cache.v1:";

/** Entries older than this are ignored (and removed on read). */
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function cacheStorageKey(scope: string, key: string): string {
  return `${CACHE_PREFIX}${scope}:${key}`;
}

export function isExpired(savedAt: number, now: number, maxAgeMs: number = MAX_AGE_MS): boolean {
  return !Number.isFinite(savedAt) || now - savedAt > maxAgeMs || savedAt > now + 60_000;
}

export type CacheWrite = <T>(scope: string, key: string, data: T) => Promise<void>;

export function createApiCache(store: KeyValueStore, clock: () => number = Date.now) {
  /** Bumped by `clear`: what was asked for before it belongs to someone who has signed out. */
  let generation = 0;

  async function write<T>(scope: string, key: string, data: T): Promise<void> {
    try {
      await store.setItem(cacheStorageKey(scope, key), JSON.stringify({ data, savedAt: clock() } satisfies CacheEntry<T>));
    } catch {
      // A full or unavailable store only costs the offline copy.
    }
  }

  return {
    /** `keep`: something only this device has, which must not run out like a copy of what the API holds. */
    async read<T>(scope: string, key: string, options: { keep?: boolean } = {}): Promise<CacheEntry<T> | null> {
      const storageKey = cacheStorageKey(scope, key);
      try {
        const raw = await store.getItem(storageKey);
        if (!raw) return null;
        const entry = JSON.parse(raw) as CacheEntry<T>;
        if (!entry || typeof entry.savedAt !== "number" || (!options.keep && isExpired(entry.savedAt, clock()))) {
          await store.removeItem(storageKey);
          return null;
        }
        return entry;
      } catch {
        return null;
      }
    },

    /** Save something known now, such as a choice the user just made. For an answer, use `writer`. */
    write,

    /**
     * For saving what a request answers: call it before sending, and save with what it returns. An
     * answer that comes after a sign-out is then dropped instead of putting the data back on the device.
     */
    writer(): CacheWrite {
      const started = generation;
      return async (scope, key, data) => {
        if (started === generation) await write(scope, key, data);
      };
    },

    /** Call it when something starts; what it returns says whether the same person is still signed in. */
    session(): () => boolean {
      const started = generation;
      return () => started === generation;
    },

    /**
     * Remove the entries whose key (after the scope) matches `shouldDrop`, whoever they belong to:
     * only the signed-in user has any, so a write does not need to know who that is.
     */
    async invalidate(shouldDrop: (key: string) => boolean): Promise<void> {
      try {
        const keys = (await store.getAllKeys()).filter(
          (k) => k.startsWith(CACHE_PREFIX) && shouldDrop(k.slice(k.indexOf(":", CACHE_PREFIX.length) + 1)),
        );
        await Promise.all(keys.map((k) => store.removeItem(k)));
      } catch {
        // A stale copy is replaced by the next fresh response anyway.
      }
    },

    /** Remove every cached entry (all users), e.g. on sign-out. */
    async clear(): Promise<void> {
      generation += 1;
      try {
        const keys = (await store.getAllKeys()).filter((k) => k.startsWith(CACHE_PREFIX));
        await Promise.all(keys.map((k) => store.removeItem(k)));
      } catch {
        // Nothing to clear.
      }
    },
  };
}

const apiCache = createApiCache({
  getItem: (k) => AsyncStorage.getItem(k),
  setItem: (k, v) => AsyncStorage.setItem(k, v),
  removeItem: (k) => AsyncStorage.removeItem(k),
  getAllKeys: () => AsyncStorage.getAllKeys(),
});

export const readCache = apiCache.read;
export const writeCache = apiCache.write;
export const cacheWriter = apiCache.writer;
export const clearApiCache = apiCache.clear;
export const currentSession = apiCache.session;

/** One display hex per owned color polish, for the gap map. */
export const GAPS_CACHE_KEY = "gaps-colors";

/** The user's storage places with their counts (#1117). */
export const STORAGE_PLACES_CACHE_KEY = "storage-places";

/** Cache entries that depend on the inventory (Collection pages, Home counts, Insights, gaps). */
export function isInventoryCacheKey(key: string): boolean {
  return key.startsWith("polishes:") || key === STORAGE_PLACES_CACHE_KEY || key === "home-summary" || key === "collection-stats" || key === "wishlist-value" || key === GAPS_CACHE_KEY;
}

/** The saved first page of the mani log. */
export const MANIS_CACHE_KEY = "manis";

/** Drop the copies a write made wrong. Called by `collectionWrite`, not by screens. */
export const invalidateInventoryCaches = ({ manis }: { manis: boolean }): Promise<void> =>
  apiCache.invalidate((key) => isInventoryCacheKey(key) || (manis && key === MANIS_CACHE_KEY));
