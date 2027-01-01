"use client";

import { useEffect, useState } from "react";
import { includedPolish, unansweredPolish, type IncludedPolishAnswer, type Polish } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { getPolish } from "@/lib/api";

/**
 * The polish of a "Looks with this polish" link (`includedPolish`, shared with the Expo app): from the
 * collection when the user owns it, else asked for, and again when the connection is back.
 */
export function useIncludedPolish(id: string | null, owned: ReadonlyMap<string, Polish> | null) {
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<IncludedPolishAnswer | null>(null);
  const { view, asks } = includedPolish(id, owned, answer, tick);

  useEffect(() => {
    if (!asks || !id) return;
    let cancelled = false;
    getPolish(id)
      .catch(unansweredPolish)
      .then((polish) => {
        if (!cancelled) setAnswer({ id, attempt: tick, polish });
      });
    return () => {
      cancelled = true;
    };
  }, [asks, id, tick]);

  return { ...view, retry };
}
