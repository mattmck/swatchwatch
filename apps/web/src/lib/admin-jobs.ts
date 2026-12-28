/** Pure rules of the admin console's ingestion Jobs tab (`/admin?tab=admin-jobs`). */

/** Poll interval while a job is queued or running. */
export const ACTIVE_JOB_POLL_MS = 5_000;
/** Poll interval when nothing is in progress (a scheduled run can still appear). */
export const IDLE_JOB_POLL_MS = 30_000;

/** Runs per page of the Job Runs tab: the most `GET reference-admin/jobs` returns. */
export const JOB_RUNS_PAGE_SIZE = 100;

export function jobRunsPageCount(total: number): number {
  return Math.max(1, Math.ceil(total / JOB_RUNS_PAGE_SIZE));
}

export type JobRunSortKey = "source" | "jobType" | "status" | "started" | "completed" | "records";
export type JobRunSort = { key: JobRunSortKey; dir: "asc" | "desc" };

interface SortableJobRun {
  ingestionJobId: number;
  jobType: string;
  startedAt: string;
  completedAt?: string;
  recordsProcessed?: number;
}

function jobTime(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/**
 * The loaded page of runs in column order; `null` keeps the API's order (newest first). Runs with no
 * value in the column (not finished, nothing counted) come last in both directions; ties keep the
 * newer run first. `source` and `status` sort by the text the table shows.
 */
export function sortJobRuns<T extends SortableJobRun>(
  jobs: ReadonlyArray<T>,
  sort: JobRunSort | null,
  shown: { source: (job: T) => string; status: (job: T) => string }
): T[] {
  if (!sort) return [...jobs];
  const key = (job: T): string | number | null => {
    switch (sort.key) {
      case "source": return shown.source(job).toLowerCase();
      case "jobType": return job.jobType;
      case "status": return shown.status(job).toLowerCase();
      case "started": return jobTime(job.startedAt);
      case "completed": return jobTime(job.completedAt);
      case "records": return job.recordsProcessed ?? null;
    }
  };
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...jobs].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === null && kb !== null) return 1;
    if (kb === null && ka !== null) return -1;
    if (ka !== null && kb !== null && ka !== kb) {
      const c = typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
      if (c !== 0) return c * sign;
    }
    return b.ingestionJobId - a.ingestionJobId;
  });
}

/** The sort after a click on a column header: first click ascending (dates and counts descending), second reverses. */
export function nextJobRunSort(current: JobRunSort | null, key: JobRunSortKey): JobRunSort {
  if (current?.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "started" || key === "completed" || key === "records" ? "desc" : "asc" };
}

interface JobState {
  status: string;
}

function isActive(job: JobState): boolean {
  return job.status === "queued" || job.status === "running";
}

export function jobPollDelayMs(jobs: ReadonlyArray<JobState>): number {
  return jobs.some(isActive) ? ACTIVE_JOB_POLL_MS : IDLE_JOB_POLL_MS;
}

/** Active jobs whose log has not been opened automatically yet (a row the admin closed stays closed). */
export function newActiveJobIds(
  jobs: ReadonlyArray<JobState & { jobId: string }>,
  alreadyOpened: ReadonlySet<string>
): string[] {
  return jobs.filter((job) => isActive(job) && !alreadyOpened.has(job.jobId)).map((job) => job.jobId);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * What went wrong inside a run that can still end `succeeded`: image uploads, hex detections and
 * pictures in AI batches (one request each) that failed. Null for a clean run.
 */
export function jobProblemSummary(metrics: Record<string, unknown> | undefined): string | null {
  const batchTotals = metrics?.aiBatchApplyTotals as { failedRequests?: unknown } | undefined;
  const parts = [
    [count(metrics?.imageUploadFailures), "image upload", "image uploads"],
    [count(metrics?.hexDetectionFailures), "hex detection", "hex detections"],
    [count(batchTotals?.failedRequests), "picture in an AI batch", "pictures in AI batches"],
  ] as const;
  const problems = parts
    .filter(([total]) => total > 0)
    .map(([total, one, many]) => `${total} ${total === 1 ? one : many} failed`);
  return problems.length > 0 ? problems.join(", ") : null;
}

/**
 * The question to ask before queueing a run, or null when none is needed. Bulk runs pull whole
 * catalogs, and overwriting replaces colors already detected.
 */
export function ingestionRunConfirmation(run: {
  sources: number;
  bulk: boolean;
  detectHex: boolean;
  overwriteHex: boolean;
}): string | null {
  const overwrites = run.detectHex && run.overwriteHex;
  if (!run.bulk && !overwrites) return null;

  const what = run.bulk
    ? `Queue a pull of the full catalog of ${run.sources} source${run.sources === 1 ? "" : "s"}?`
    : "Queue this run?";
  const ai = run.detectHex ? " It runs AI hex detection (billed per image)." : "";
  const replace = overwrites ? " It replaces detected colors that shades already have." : "";
  return `${what}${ai}${replace}`;
}
