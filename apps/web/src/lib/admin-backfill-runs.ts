/**
 * The admin console's backfill runs. A backfill is a loop of batch requests made by the browser;
 * the loop and its totals live here, outside React, so following a link to another page of the app
 * neither stops a run nor loses its report. Closing or reloading the browser tab still ends it.
 * Requests, notices and the unload warning are injected (`use-admin-backfills.ts` wires them).
 */
import { type BackfillReport, mergeBackfillTotals, readBackfillCursor, type ShadePair } from "./admin-backfills";

export interface BackfillJob {
  id: string;
  title: string;
  path: string;
  cursorKey: string;
  nextKey: string;
  /** False for jobs with no dry run: `dryRun` is then left out of the request. */
  dryRun: boolean;
  uncappedLists?: string[];
}

/** The card's form as it was when the run started, so a reopened tab resumes with the same options. */
export interface BackfillSettings {
  startAfterText: string;
  limitText: string;
  sourcesText: string;
  pairsText?: string;
  options: Record<string, boolean>;
}

export interface BackfillRequest {
  /** The button's label: "Dry run", "Apply" or "Run". */
  mode: string;
  dryRun: boolean;
  from: number;
  limit: number;
  sources: string[] | null;
  /** Approved shade pairs (`approvedPairs`): the run touches only these. */
  pairs?: ShadePair[] | null;
  settings: BackfillSettings;
  /**
   * Carry on with the earlier totals instead of starting over. Everything but `from` and `limit`
   * then comes from the run being resumed, so a form edited since cannot widen it (#913).
   */
  resume?: boolean;
}

export interface BackfillRun {
  status: "idle" | "running" | "done" | "stopped" | "failed";
  /** Stop was pressed; the current batch is still in flight. */
  stopping: boolean;
  dryRun: boolean;
  totals: BackfillReport;
  batches: number;
  startedAfter: number;
  /** Where a stopped or failed run resumes; null once a run reaches the end. */
  cursor: number | null;
  error: string | null;
  settings: BackfillSettings | null;
}

export interface BackfillNotice {
  /** The job id: a later notice replaces the earlier one. */
  id: string;
  kind: "running" | "done" | "stopped" | "failed";
  title: string;
  description: string;
}

interface BackfillRunDeps {
  runBatch: (path: string, body: Record<string, unknown>) => Promise<BackfillReport>;
  /** The partial report a failed batch carries, if any. */
  readPartial: (err: unknown) => BackfillReport | null;
  /** Called only while the Backfills tab is not on the page. */
  notify: (notice: BackfillNotice) => void;
  clearNotice: (id: string) => void;
  /** True while any run would be lost by closing the browser tab. */
  setUnloadGuard: (on: boolean) => void;
}

export const IDLE_BACKFILL_RUN: BackfillRun = {
  status: "idle",
  stopping: false,
  dryRun: true,
  totals: {},
  batches: 0,
  startedAfter: 0,
  cursor: null,
  error: null,
  settings: null,
};

export function createBackfillRunStore(deps: BackfillRunDeps) {
  const runs = new Map<string, BackfillRun>();
  const active = new Map<string, { title: string; mode: string }>();
  /** How each job's latest run was started, for Resume. */
  const requests = new Map<string, BackfillRequest>();
  const listeners = new Set<() => void>();
  let watchers = 0;

  const get = (id: string): BackfillRun => runs.get(id) ?? IDLE_BACKFILL_RUN;

  function update(id: string, patch: Partial<BackfillRun>) {
    runs.set(id, { ...get(id), ...patch });
    listeners.forEach((listener) => listener());
  }

  function finish(job: BackfillJob, mode: string, patch: Partial<BackfillRun> & { status: BackfillNotice["kind"] }) {
    update(job.id, { ...patch, stopping: false });
    active.delete(job.id);
    if (active.size === 0) deps.setUnloadGuard(false);
    if (watchers > 0) return;
    const { status, cursor, error } = get(job.id);
    const resume = `To carry on, open Admin → Backfills and choose Resume after ${cursor}.`;
    deps.notify({
      id: job.id,
      kind: patch.status,
      title: `${job.title} backfill ${status === "done" ? "finished" : status}`,
      description:
        status === "done"
          ? `${mode} done. The results are in Admin → Backfills until you close or reload this browser tab.`
          : status === "failed"
            ? `A batch failed (${error}). ${resume}`
            : resume,
    });
  }

  async function start(job: BackfillJob, asked: BackfillRequest): Promise<void> {
    if (active.has(job.id)) return;
    const earlier = asked.resume ? requests.get(job.id) : undefined;
    const request: BackfillRequest = earlier
      ? {
          ...earlier,
          from: asked.from,
          limit: asked.limit,
          settings: { ...earlier.settings, limitText: asked.settings.limitText },
          resume: true,
        }
      : asked;
    requests.set(job.id, request);
    active.set(job.id, { title: job.title, mode: request.mode });
    deps.setUnloadGuard(true);
    update(job.id, {
      ...(request.resume ? {} : { totals: {}, batches: 0, startedAfter: request.from, cursor: null }),
      status: "running",
      stopping: false,
      error: null,
      dryRun: request.dryRun,
      settings: request.settings,
    });

    const addReport = (report: BackfillReport) => ({
      totals: mergeBackfillTotals(get(job.id).totals, report, [job.nextKey, "dryRun"], { uncapped: job.uncappedLists }),
      batches: get(job.id).batches + 1,
    });

    let after = request.from;
    try {
      for (;;) {
        const report = await deps.runBatch(job.path, {
          [job.cursorKey]: after,
          limit: request.limit,
          ...(job.dryRun ? { dryRun: request.dryRun } : {}),
          ...request.settings.options,
          ...(request.sources ? { sources: request.sources } : {}),
          ...(request.pairs ? { approvedPairs: request.pairs } : {}),
        });
        const next = readBackfillCursor(report, job.nextKey);
        update(job.id, { ...addReport(report), cursor: next });
        if (next === null) return finish(job, request.mode, { status: "done" });
        after = next;
        if (get(job.id).stopping) return finish(job, request.mode, { status: "stopped" });
      }
    } catch (err) {
      // A batch that stopped part-way (the removal job's source re-enabled mid-batch answers 409
      // with `result`) still did work: fold it in and resume from its cursor, not the batch start.
      const partial = deps.readPartial(err);
      finish(job, request.mode, {
        ...(partial ? addReport(partial) : {}),
        status: "failed",
        cursor: (partial && readBackfillCursor(partial, job.nextKey)) ?? after,
        error: err instanceof Error ? err.message : "Batch failed",
      });
    }
  }

  return {
    get,
    start,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    /** Ends a run after its current batch. */
    requestStop(id: string) {
      if (active.has(id)) update(id, { stopping: true });
    },
    /** The Backfills tab is on the page until the returned function is called. */
    watch() {
      watchers += 1;
      active.forEach((_, id) => deps.clearNotice(id));
      return () => {
        watchers -= 1;
        if (watchers > 0) return;
        active.forEach(({ title, mode }, id) =>
          deps.notify({
            id,
            kind: "running",
            title: `${title} backfill still running`,
            description: `${mode} carries on while this browser tab stays open. Open Admin → Backfills to watch or stop it.`,
          })
        );
      };
    },
  };
}
