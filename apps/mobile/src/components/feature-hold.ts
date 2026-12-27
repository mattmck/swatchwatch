import { createContext, useContext, useEffect } from "react";

/** Set by `FeatureGate`: tells it that something on the screen must not be taken away yet. */
export const FeatureHoldContext = createContext<((change: 1 | -1) => void) | null>(null);

/**
 * While `active`, a feature that is switched off keeps its open screen: for a form that would lose
 * what was typed. The rest of the app hides the feature at once.
 */
export function useFeatureHold(active: boolean): void {
  const hold = useContext(FeatureHoldContext);
  useEffect(() => {
    if (!active || !hold) return;
    hold(1);
    return () => hold(-1);
  }, [active, hold]);
}
