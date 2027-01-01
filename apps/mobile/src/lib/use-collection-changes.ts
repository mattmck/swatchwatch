import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import type { Polish } from "swatchwatch-shared";
import { createRefreshGate, onCollectionChanged } from "./collection-events";

/**
 * Refetch what this screen shows after a write anywhere in the app: at once while it is in front,
 * else when it comes back. `refresh` must be stable (`useCallback`). `behindOnly`: not for a write
 * made on the screen itself.
 */
export function useRefreshOnCollectionChange(refresh: () => void, options: { manisOnly?: boolean; behindOnly?: boolean } = {}): void {
  const [gate] = useState(createRefreshGate);
  const { manisOnly = false, behindOnly = false } = options;

  useEffect(
    () =>
      onCollectionChanged((change) => {
        if (manisOnly && !change.manis) return;
        if (behindOnly) gate.changedBehind();
        else gate.changed(refresh);
      }),
    [gate, manisOnly, behindOnly, refresh],
  );

  useFocusEffect(
    useCallback(() => {
      gate.focus(refresh);
      return () => gate.blur();
    }, [gate, refresh]),
  );
}

/**
 * For rows with status buttons (search results, matches, suggestions), which must not be fetched again
 * under the user's finger. A write that says which polish it was goes into its row at once, also while
 * the screen is behind another; after one that does not (a removal, an import, a lost answer) `reload`
 * asks again when the screen comes back. The screen's own writes are handled where they are made.
 * `manis`: the rows show wear too. Both callbacks must be stable (`useCallback`).
 */
export function useRowsOnCollectionChange(rows: { replace: (id: string, polish: Polish) => void; reload: () => void; manis?: boolean }): void {
  const { replace, reload, manis = false } = rows;
  const [behind] = useState(createRefreshGate);

  useEffect(
    () =>
      onCollectionChanged((change) => {
        if (change.polish) replace(change.polish.id, change.polish);
        else if (manis || !change.manis) behind.changedBehind();
      }),
    [behind, manis, replace],
  );

  useFocusEffect(
    useCallback(() => {
      behind.focus(reload);
      return () => behind.blur();
    }, [behind, reload]),
  );
}
