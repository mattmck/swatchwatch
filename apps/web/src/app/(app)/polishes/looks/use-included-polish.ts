"use client";

import { useEffect, useState } from "react";
import type { Polish } from "swatchwatch-shared";
import { useOnlineRetry } from "@/hooks/use-online-retry";
import { ApiError, getPolish } from "@/lib/api";

/**
 * The polish of a "Looks with this polish" link: from the collection when the user owns it, else asked
 * for. `gone` when there is no such polish (for this user).
 */
export function useIncludedPolish(id: string | null, owned: ReadonlyMap<string, Polish> | null) {
  const { tick, retry } = useOnlineRetry();
  const [answer, setAnswer] = useState<{ id: string; tick: number; polish: Polish | "gone" | null } | null>(null);
  const mine = (id && owned?.get(id)) || null;
  const known = answer?.id === id && answer.polish !== null;
  const ask = id !== null && owned !== null && !mine && !known;

  useEffect(() => {
    if (!ask || !id) return;
    let cancelled = false;
    getPolish(id).then(
      (polish) => !cancelled && setAnswer({ id, tick, polish }),
      (error: unknown) => {
        const gone = error instanceof ApiError && error.status === 404;
        if (!cancelled) setAnswer({ id, tick, polish: gone ? "gone" : null });
      }
    );
    return () => {
      cancelled = true;
    };
  }, [ask, id, tick]);

  if (!id) return { status: "none" as const, polish: null, retry };
  const found = mine ?? (answer?.id === id ? answer.polish : null);
  if (found === "gone") return { status: "gone" as const, polish: null, retry };
  if (found) return { status: "ready" as const, polish: found, retry };
  return { status: answer?.id === id && answer.tick === tick ? ("error" as const) : ("loading" as const), polish: null, retry };
}
