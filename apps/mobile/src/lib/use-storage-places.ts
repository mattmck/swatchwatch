import { useCallback, useEffect, useState } from "react";
import type { StoragePlacesResponse } from "swatchwatch-shared";
import { errorMessage, listStoragePlaces } from "@/api/client";
import { useAuth } from "@/auth/auth-provider";
import { cacheWriter, readCache, STORAGE_PLACES_CACHE_KEY } from "./api-cache";
import { onCollectionChanged } from "./collection-events";
import { useUserFeatures } from "./use-user-features";

export interface StoragePlacesState extends StoragePlacesResponse {
  /** False until there is an answer or a saved copy. */
  known: boolean;
  /** The API has answered since the screen opened: only then a place that is not listed is gone. */
  answered: boolean;
  error: string | null;
  retry: () => void;
}

const NONE: StoragePlacesResponse = { places: [], withoutPlace: 0 };

/**
 * The user's storage places (#1117) while the feature is on: the saved copy first, then the API's answer, asked
 * for again after every write in the app. The copy is one of the per-user ones that sign-out wipes.
 */
export function useStoragePlaces(): StoragePlacesState {
  const { storagePlaces: on } = useUserFeatures();
  const { user } = useAuth();
  const scope = user ? String(user.userId) : null;
  const [data, setData] = useState<{ scope: string; answer: StoragePlacesResponse; answered: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => (on ? onCollectionChanged(retry) : undefined), [on, retry]);
  useEffect(() => {
    if (!on || !scope) return;
    let cancelled = false;
    const save = cacheWriter();
    void readCache<StoragePlacesResponse>(scope, STORAGE_PLACES_CACHE_KEY).then((entry) => {
      // Never in place of an answer that came first.
      if (entry && !cancelled) setData((now) => (now?.scope === scope ? now : { scope, answer: entry.data, answered: false }));
    });
    listStoragePlaces().then(
      ({ places, withoutPlace }) => {
        if (cancelled) return;
        const answer = { places, withoutPlace };
        setData({ scope, answer, answered: true });
        setError(null);
        void save(scope, STORAGE_PLACES_CACHE_KEY, answer);
      },
      (err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Couldn't load your places."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [on, scope, attempt]);

  const mine = on && data !== null && data.scope === scope ? data : null;
  return { ...(mine?.answer ?? NONE), known: mine !== null, answered: mine?.answered ?? false, error: on ? error : null, retry };
}
