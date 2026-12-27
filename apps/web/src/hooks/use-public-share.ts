"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ApiError } from "@/lib/api";
import { publicShareView, type PublicShareResult, type PublicShareView, type SharedThing } from "@/lib/public-share";
import { readShareToken } from "@/lib/wishlist-share";

/** Load what the page's `?token=` opens. `load` must be the same function on every render. */
export function usePublicShare<T>(
  thing: SharedThing,
  load: (token: string) => Promise<T>
): { view: PublicShareView<T>; retry: () => void } {
  const token = readShareToken(useSearchParams());
  const [tries, setTries] = useState(0);
  const request = `${token}#${tries}`;
  const [answer, setAnswer] = useState<{ request: string; result: PublicShareResult<T> } | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const settle = (result: PublicShareResult<T>) => {
      if (!cancelled) setAnswer({ request, result });
    };
    load(token).then(
      (data) => settle({ ok: true, data }),
      (error: unknown) =>
        settle(
          error instanceof ApiError
            ? { ok: false, status: error.status, code: (error.body as { code?: string } | undefined)?.code }
            : { ok: false }
        )
    );
    return () => {
      cancelled = true;
    };
  }, [load, request, token]);

  return {
    view: publicShareView(thing, token, answer?.request === request ? answer.result : undefined),
    retry: () => setTries((n) => n + 1),
  };
}
