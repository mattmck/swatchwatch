import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { createRefreshGate, onCollectionChanged } from "./collection-events";

/**
 * Refetch what this screen shows after a write anywhere in the app: at once while it is in front,
 * else when it comes back. `refresh` must be stable (`useCallback`).
 */
export function useRefreshOnCollectionChange(refresh: () => void, options: { manisOnly?: boolean } = {}): void {
  const [gate] = useState(createRefreshGate);
  const manisOnly = options.manisOnly ?? false;

  useEffect(
    () =>
      onCollectionChanged((change) => {
        if (!manisOnly || change.manis) gate.changed(refresh);
      }),
    [gate, manisOnly, refresh],
  );

  useFocusEffect(
    useCallback(() => {
      gate.focus(refresh);
      return () => gate.blur();
    }, [gate, refresh]),
  );
}
