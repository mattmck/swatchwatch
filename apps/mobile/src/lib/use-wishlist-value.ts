import type { ListPriceFields } from "swatchwatch-shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { errorMessage, listAllPolishes } from "@/api/client";
import { cacheWriter, readCache } from "./api-cache";
import { slimWishlistRows, WISHLIST_VALUE_CACHE_KEY, wishlistValueView, type WishlistValueView } from "./wishlist-value";

export interface WishlistValueState {
  /** Null until something is known, or while `enabled` is false. */
  value: WishlistValueView | null;
  /** The last request failed; `value` is then the saved copy, or null. */
  error: string | null;
  retry: () => void;
}

/**
 * The wishlist's brand list-price totals: every wishlist row is fetched once per `refreshToken`
 * (not the visible page), shown from the per-user api-cache first (stale-while-revalidate) and
 * saved back slimmed to the price fields. A failed fetch keeps the saved copy.
 */
export function useWishlistValue(scope: string | undefined, enabled: boolean, refreshToken = 0): WishlistValueState {
  const [rows, setRows] = useState<ListPriceFields[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || !scope) return;
    let cancelled = false;
    const save = cacheWriter();
    void readCache<ListPriceFields[]>(scope, WISHLIST_VALUE_CACHE_KEY).then((entry) => {
      // Never replace a fresh response that arrived first.
      if (entry && !cancelled) setRows((current) => current ?? entry.data);
    });
    listAllPolishes({ status: ["wishlist"] })
      .then((fresh) => {
        if (cancelled) return;
        const slim = slimWishlistRows(fresh);
        setRows(slim);
        setError(null);
        void save(scope, WISHLIST_VALUE_CACHE_KEY, slim);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Couldn't load your wishlist."));
      });
    return () => {
      cancelled = true;
    };
  }, [scope, enabled, refreshToken, attempt]);

  const value = useMemo(() => (enabled && rows ? wishlistValueView(rows) : null), [enabled, rows]);
  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);
  return { value, error: enabled ? error : null, retry };
}
