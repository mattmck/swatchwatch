import { useCallback, useEffect, useMemo, useState } from "react";
import type { Polish, SavedLook } from "swatchwatch-shared";
import { ApiError, getPolish } from "@/api/client";
import { unknownShadeIds } from "./saved-look-view";

const NONE: ReadonlyMap<string, Polish> = new Map();

/**
 * The polishes of an open saved look: those in `owned`, and the others asked for one by one. One the
 * catalog no longer has is left out; when a request fails, nothing is known (`failed`).
 */
export function useLookPolishes(look: SavedLook | null, owned: ReadonlyMap<string, Polish>) {
  const wanted = look ? unknownShadeIds(look, owned).join() : "";
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ wanted: string; attempt: number; rows: Polish[] | null } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    Promise.all(
      wanted.split(",").map((id) =>
        getPolish(id).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        }),
      ),
    ).then(
      (rows) => !cancelled && setAnswer({ wanted, attempt, rows: rows.filter((row) => row !== null) }),
      () => !cancelled && setAnswer({ wanted, attempt, rows: null }),
    );
    return () => {
      cancelled = true;
    };
  }, [wanted, attempt]);

  const current = answer?.wanted === wanted && answer.attempt === attempt ? answer : null;
  const rows = current?.rows ?? null;
  const polishes = useMemo(() => (look ? new Map([...owned, ...(rows ?? []).map((row) => [row.id, row] as const)]) : NONE), [look, owned, rows]);
  return {
    polishes,
    loading: wanted !== "" && !current,
    failed: current !== null && current.rows === null,
    onRetry: useCallback(() => setAttempt((n) => n + 1), []),
  };
}
