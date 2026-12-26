"use client";

import { useEffect, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { type BackfillRun, createBackfillRunStore, IDLE_BACKFILL_RUN } from "@/lib/admin-backfill-runs";
import type { BackfillReport } from "@/lib/admin-backfills";
import { ApiError, runAdminBackfillBatch } from "@/lib/api";

const warnBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
const toastId = (id: string) => `backfill-${id}`;
const TOASTS = { running: toast.info, done: toast.success, stopped: toast.warning, failed: toast.error };

/** The partial batch report an `ApiError` body carries as `result` (object), or null. */
function partialBatchResult(err: unknown): BackfillReport | null {
  if (!(err instanceof ApiError) || typeof err.body !== "object" || err.body === null) return null;
  const result = (err.body as { result?: unknown }).result;
  return typeof result === "object" && result !== null && !Array.isArray(result) ? (result as BackfillReport) : null;
}

/** One per page load, so runs outlive the page that started them. */
export const backfillRuns = createBackfillRunStore({
  runBatch: runAdminBackfillBatch,
  readPartial: partialBatchResult,
  notify: ({ id, kind, title, description }) => {
    TOASTS[kind](title, { id: toastId(id), description, duration: Infinity });
  },
  clearNotice: (id) => {
    toast.dismiss(toastId(id));
  },
  setUnloadGuard: (on) => {
    if (on) window.addEventListener("beforeunload", warnBeforeUnload);
    else window.removeEventListener("beforeunload", warnBeforeUnload);
  },
});

export function useBackfillRun(id: string): BackfillRun {
  return useSyncExternalStore(
    backfillRuns.subscribe,
    () => backfillRuns.get(id),
    () => IDLE_BACKFILL_RUN
  );
}

/** Tells the store that the Backfills tab is on the page, so runs need no notices. */
export function useWatchBackfills(): void {
  useEffect(() => backfillRuns.watch(), []);
}
