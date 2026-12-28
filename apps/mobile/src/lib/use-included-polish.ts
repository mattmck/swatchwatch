import { useCallback, useEffect, useState } from "react";
import type { Polish } from "swatchwatch-shared";
import { ApiError, getPolish } from "@/api/client";

export type IncludedPolish = { status: "none" | "loading" | "error" | "gone"; polish: null } | { status: "ready"; polish: Polish };

/** The `with` parameter of `/looks`: a polish id, or null for anything else. */
export function includedPolishId(value: string | string[] | undefined): string | null {
  const id = Array.isArray(value) ? value[0] : value;
  return id && /^[1-9]\d{0,17}$/.test(id) ? id : null;
}

/**
 * The polish of "Looks with this polish" (web: `use-included-polish.ts`): from the collection when the
 * user owns it, else asked for. `gone` when there is no such polish for this user.
 */
export function useIncludedPolish(id: string | null, owned: ReadonlyMap<string, Polish> | null): IncludedPolish & { retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [answer, setAnswer] = useState<{ id: string; attempt: number; polish: Polish | "gone" | null } | null>(null);
  const mine = (id && owned?.get(id)) || null;
  const known = answer?.id === id && answer.polish !== null;
  const asks = id !== null && owned !== null && !mine && !known;

  useEffect(() => {
    if (!asks || !id) return;
    let cancelled = false;
    getPolish(id).then(
      (polish) => !cancelled && setAnswer({ id, attempt, polish }),
      (error: unknown) => {
        const gone = error instanceof ApiError && error.status === 404;
        if (!cancelled) setAnswer({ id, attempt, polish: gone ? "gone" : null });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [asks, id, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (!id) return { status: "none", polish: null, retry };
  const found = mine ?? (answer?.id === id ? answer.polish : null);
  if (found === "gone") return { status: "gone", polish: null, retry };
  if (found) return { status: "ready", polish: found, retry };
  return { status: answer?.id === id && answer.attempt === attempt ? "error" : "loading", polish: null, retry };
}
