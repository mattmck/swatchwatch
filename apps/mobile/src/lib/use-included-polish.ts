import { useCallback, useEffect, useState } from "react";
import { includedPolish, unansweredPolish, type IncludedPolish, type IncludedPolishAnswer, type Polish } from "swatchwatch-shared";
import { getPolish } from "@/api/client";

/**
 * The polish of "Looks with this polish" (`includedPolish`, shared with the web): from the collection when the
 * user owns it, else asked for. The user asks again; nothing here tells that the connection is back.
 */
export function useIncludedPolish(id: string | null, owned: ReadonlyMap<string, Polish> | null): IncludedPolish & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<IncludedPolishAnswer | null>(null);
  const { view, asks } = includedPolish(id, owned, answer, attempt);

  useEffect(() => {
    if (!asks || !id) return;
    let cancelled = false;
    void getPolish(id)
      .catch(unansweredPolish)
      .then((polish) => {
        if (!cancelled) setAnswer({ id, attempt, polish });
      });
    return () => {
      cancelled = true;
    };
  }, [asks, id, attempt]);

  return { ...view, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
