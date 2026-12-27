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
