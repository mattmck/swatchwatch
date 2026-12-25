import { trackException } from "./telemetry";
import {
  AI_BATCHES_METRICS_KEY,
  CHECKPOINT_METRICS_KEY,
  CONTINUATION_QUEUED_STAGE,
  isAiBatchPending,
  readCheckpointFromMetrics,
  readJobAiBatches,
  RESUME_MESSAGE_METRICS_KEY,
  type IngestionCheckpoint,
  type IngestionJobQueueMessage,
  type IngestionJobRequest,
} from "./ingestion-continuation";
import {
  buildRequestedMetrics,
  JOB_REQUEST_METRICS_KEY,
  parseNormalizedRequest,
  parsePositiveInt,
  withPipelineMetrics,
} from "./ingestion-job-request";
import { INGESTION_JOB_FINGERPRINT_SQL } from "./ingestion-repo";
import { appendJobLogEntries, createJobLogEntry, sanitizeJobLog } from "./job-log";

/**
 * Recovery of stranded ingestion jobs (#630): rows still `running` that no worker, queue message
 * or AI batch poll will ever finish. The same-source guard would skip their source for good.
 *
 * One rule, used by the `ingestion-stranded-sweep` timer and by
 * `POST /api/ingestion-admin/stranded-jobs/backfill`. A job is stranded when nothing the server
 * writes on its row (pipeline stage, checkpoint, log lines) is newer than the threshold. Then:
 *
 * - the run had failed and only the failure was not recorded → `fail`, with that error;
 * - AI batches are still pending → `hand_to_poller`: `awaiting_ai` with the message that resumes
 *   the pull, so the batch results are applied first;
 * - it can continue from its checkpoint → `requeue`;
 * - anything else, or a job already recovered {@link MAX_STRANDED_RECOVERIES} times → `fail`
 *   (with batches pending at that point, the poller applies them and then fails the job).
 *
 * Recovering a job that was only waiting its turn does no harm: the new message carries the next
 * `continuationCount`, so the worker drops the old one as stale.
 */

export const DEFAULT_STRANDED_SWEEP_SCHEDULE = "0 45 * * * *";
/**
 * The longest legitimate silence is a continuation waiting behind a bulk run: 36 minutes measured
 * on dev (64 sources, 3 instances), about 4 hours if 71 jobs each used the full 10-minute
 * `functionTimeout` on 3 instances. A worker itself is silent for at most those 10 minutes.
 */
export const DEFAULT_STRANDED_AFTER_MINUTES = 360;
const MIN_STRANDED_AFTER_MINUTES = 60;
const MAX_STRANDED_AFTER_MINUTES = 10_080;
/**
 * `awaiting_ai` jobs belong to the poller, which writes the row on every poll. Azure OpenAI ends a
 * batch within 24 hours, so a job not polled for twice that long has no poller (batch mode is off).
 */
export const AWAITING_AI_ABANDONED_MINUTES = 48 * 60;
/** Recoveries (re-queue or hand-over) one job may get in its lifetime before it is failed. */
export const MAX_STRANDED_RECOVERIES = 3;
/** Key in `ingestion_job.metrics_json` counting the recoveries; the worker and poller carry it. */
export const STRANDED_RECOVERY_METRICS_KEY = "strandedRecovery";
export const STRANDED_STAGE = "stranded";

const DEFAULT_BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 200;
/** Most batches one timer run reads. */
const MAX_SWEEP_BATCHES = 20;
const AWAITING_AI_STAGE = "awaiting_ai";

export type StrandedJobAction = "none" | "hand_to_poller" | "requeue" | "fail";

/** A `running` job older than the threshold, as {@link SELECT_RUNNING_INGESTION_JOBS_SQL} returns it. */
export interface RunningIngestionJobRow {
  jobId: number | string;
  source: string;
  startedAt: string | Date;
  /** Database time of the scan. */
  scannedAt: string | Date;
  metrics: Record<string, unknown> | null;
  fingerprint: string;
}

export interface StrandedJobPlan {
  action: StrandedJobAction;
  reason: string;
  lastProgressAt: Date;
  minutesSinceProgress: number;
  /** Recoveries the job already had. */
  recoveries: number;
  /** `requeue`: the message to enqueue. `hand_to_poller`: what the poller enqueues, or null. */
  message: IngestionJobQueueMessage | null;
  /** Why {@link message} is null although work may remain. */
  resumeUnavailable: string | null;
}

/** $1 threshold minutes, $2 last ingestion_job_id seen, $3 limit. A job younger than the threshold cannot be stranded. */
export const SELECT_RUNNING_INGESTION_JOBS_SQL = `SELECT j.ingestion_job_id::text AS "jobId",
       s.name AS source,
       j.started_at AS "startedAt",
       now() AS "scannedAt",
       j.metrics_json AS metrics,
       ${INGESTION_JOB_FINGERPRINT_SQL} AS fingerprint
FROM ingestion_job j
JOIN data_source s ON s.data_source_id = j.data_source_id
WHERE j.status = 'running'
  AND j.started_at < now() - make_interval(mins => $1::int)
  AND j.ingestion_job_id > $2::bigint
ORDER BY j.ingestion_job_id
LIMIT $3`;

export function strandedSweepSchedule(env: NodeJS.ProcessEnv = process.env): string {
  return env.INGESTION_STRANDED_SWEEP_SCHEDULE?.trim() || DEFAULT_STRANDED_SWEEP_SCHEDULE;
}

/** `INGESTION_STRANDED_AFTER_MINUTES` (default 360, clamped 60–10080). */
export function getStrandedAfterMinutes(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(String(env.INGESTION_STRANDED_AFTER_MINUTES ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_STRANDED_AFTER_MINUTES;
  return Math.min(MAX_STRANDED_AFTER_MINUTES, Math.max(MIN_STRANDED_AFTER_MINUTES, parsed));
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function toTime(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value !== "string") return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** The newest time anything was written about the job: start, stage, worker, checkpoint, batches, log. */
export function readLastProgress(startedAt: string | Date, metrics: Record<string, unknown>): Date {
  const times = [
    startedAt,
    toRecord(metrics.pipeline).updatedAt,
    toRecord(metrics[CHECKPOINT_METRICS_KEY]).updatedAt,
    metrics.workerStartedAt,
    metrics.workerPausedAt,
    ...readJobAiBatches(metrics).entries.flatMap((batch) => [batch.submittedAt, batch.lastPolledAt]),
    ...sanitizeJobLog(metrics.logs).map((entry) => entry.ts),
  ].flatMap((value) => toTime(value) ?? []);
  return new Date(Math.max(0, ...times));
}

function readRecoveries(metrics: Record<string, unknown>): number {
  const count = toRecord(metrics[STRANDED_RECOVERY_METRICS_KEY]).count;
  return typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

/**
 * The job's request. Rows written before it was stored (`jobRequest`) are rebuilt from the echoed
 * options, but only when the row proves the run was exhaustive: guessing wrong would end a
 * whole-store run after one page, or turn a one-page run into a whole-store one.
 */
function readJobRequest(source: string, metrics: Record<string, unknown>): IngestionJobRequest | null {
  const stored = metrics[JOB_REQUEST_METRICS_KEY];
  const request = parseNormalizedRequest(
    stored !== undefined
      ? stored
      : metrics.requestedExhaustive === true
        ? {
            source,
            searchTerm: metrics.searchTerm,
            page: metrics.requestedPage,
            pageSize: metrics.requestedPageSize,
            maxRecords: metrics.maxRecords,
            recentDays: metrics.recentDays,
            materializeToInventory: metrics.materializeToInventory,
            detectHexFromImage: metrics.detectHexFromImage,
            detectHexOnSuspiciousOnly: metrics.detectHexOnSuspiciousOnly,
            overwriteDetectedHex: metrics.overwriteDetectedHex,
            exhaustive: true,
          }
        : null
  );
  return request && request.source === source ? request : null;
}

/** The queue message that continues the job from its checkpoint, or why there is none. */
function buildResumeMessage(
  jobId: number,
  source: string,
  metrics: Record<string, unknown>,
  now: Date
): { message: IngestionJobQueueMessage | null; unavailable: string | null } {
  const request = readJobRequest(source, metrics);
  if (!request) {
    return { message: null, unavailable: "the row does not hold the job's full request" };
  }
  const triggeredBy = metrics.triggeredByUserId;
  const userId = triggeredBy === null ? null : parsePositiveInt(triggeredBy);
  if (userId === null && triggeredBy !== null) {
    return { message: null, unavailable: "the row does not say who started the job" };
  }
  const saved = readCheckpointFromMetrics(metrics);
  if (saved && saved.pagesCompleted > 0 && !request.exhaustive) {
    // A one-page run whose page is done: nothing is left to pull.
    return { message: null, unavailable: null };
  }
  const checkpoint: IngestionCheckpoint = {
    ...(saved ?? {
      nextPage: request.page,
      recordOffset: 0,
      pagesCompleted: 0,
      recordsProcessed: 0,
      continuationCount: 0,
    }),
    // The next generation, so a message of the old one that still turns up is dropped as stale.
    continuationCount: (saved?.continuationCount ?? 0) + 1,
    updatedAt: now.toISOString(),
  };
  return {
    message: {
      jobId,
      userId,
      queuedAt: typeof metrics.queuedAt === "string" ? metrics.queuedAt : now.toISOString(),
      request,
      requestedMetrics: buildRequestedMetrics(
        request,
        userId,
        typeof metrics.triggeredBy === "string" ? metrics.triggeredBy : undefined
      ),
      checkpoint,
    },
    unavailable: null,
  };
}

/** The error a failed run logged on its row (`Job 46 failed: …`), if any. */
function readLoggedFailure(jobId: number, metrics: Record<string, unknown>): string | null {
  const prefix = `Job ${jobId} failed: `;
  const entry = sanitizeJobLog(metrics.logs)
    .reverse()
    .find((line) => line.level === "error" && line.msg.startsWith(prefix));
  return entry ? entry.msg.slice(prefix.length) : null;
}

/** What to do with one `running` job. Pure; `now` is the database time of the scan. */
export function planStrandedJob(
  row: Pick<RunningIngestionJobRow, "jobId" | "source" | "startedAt" | "metrics">,
  now: Date,
  strandedAfterMinutes: number
): StrandedJobPlan {
  const jobId = Number(row.jobId);
  const metrics = toRecord(row.metrics);
  const pipeline = toRecord(metrics.pipeline);
  const stage = typeof pipeline.stage === "string" && pipeline.stage ? pipeline.stage : "unknown";
  const lastProgressAt = readLastProgress(row.startedAt, metrics);
  const minutesSinceProgress = Math.floor((now.getTime() - lastProgressAt.getTime()) / 60_000);
  const recoveries = readRecoveries(metrics);
  const plan = (action: StrandedJobAction, reason: string, extra: Partial<StrandedJobPlan> = {}): StrandedJobPlan => ({
    action,
    reason,
    lastProgressAt,
    minutesSinceProgress,
    recoveries,
    message: null,
    resumeUnavailable: null,
    ...extra,
  });

  if (minutesSinceProgress < strandedAfterMinutes) {
    return plan("none", `made progress ${minutesSinceProgress} minutes ago`);
  }
  if (stage === AWAITING_AI_STAGE) {
    return minutesSinceProgress < Math.max(strandedAfterMinutes, AWAITING_AI_ABANDONED_MINUTES)
      ? plan("none", "waiting on its AI batches; the batch poller owns it")
      : plan("fail", `waited ${minutesSinceProgress} minutes for its AI batches without being polled`);
  }
  if (pipeline.status === "failed") {
    const failure = readLoggedFailure(jobId, metrics);
    return plan("fail", `the run failed at ${stage} but the failure was not recorded${failure ? `: ${failure}` : ""}`);
  }

  const capped = recoveries >= MAX_STRANDED_RECOVERIES;
  const { message, unavailable } = buildResumeMessage(jobId, row.source, metrics, now);
  const pendingBatches = readJobAiBatches(metrics).entries.filter(isAiBatchPending).length;
  if (pendingBatches > 0) {
    // A store found closed has nothing left to pull; the poller ends the job at store_closed.
    const storeClosed = Object.keys(toRecord(metrics.storeClosed)).length > 0;
    // At the cap the results are still applied, but the pull is not resumed: the poller then fails the job.
    const resumeUnavailable = capped ? `already recovered ${recoveries} times` : unavailable;
    return plan("hand_to_poller", `stopped at ${stage} with ${pendingBatches} AI batch(es) pending`, {
      message: storeClosed || capped ? null : message,
      resumeUnavailable: storeClosed ? null : resumeUnavailable,
    });
  }
  if (capped) {
    return plan("fail", `no progress since ${stage} after ${recoveries} recoveries`);
  }
  if (message?.checkpoint) {
    const { nextPage, recordOffset } = message.checkpoint;
    return plan("requeue", `stopped at ${stage}; continues at page ${nextPage}, record ${recordOffset}`, { message });
  }
  return plan("fail", `stopped at ${stage} and cannot continue: ${unavailable ?? "its page was done but the result was not recorded"}`);
}

/** The row's metrics after the planned action. */
export function buildRecoveredMetrics(
  row: Pick<RunningIngestionJobRow, "metrics">,
  plan: StrandedJobPlan,
  now: Date
): Record<string, unknown> {
  const metrics = toRecord(row.metrics);
  const at = now.toISOString();
  const recovered: Record<string, unknown> = {
    ...metrics,
    logs: appendJobLogEntries(metrics.logs, [
      createJobLogEntry(plan.action === "fail" ? "error" : "warn", `[stranded-sweep] ${describeOutcome(plan)}`, {
        lastProgressAt: plan.lastProgressAt.toISOString(),
        minutesSinceProgress: plan.minutesSinceProgress,
      }),
    ]),
    [STRANDED_RECOVERY_METRICS_KEY]: {
      count: plan.recoveries + (plan.action === "fail" ? 0 : 1),
      lastAction: plan.action,
      lastReason: plan.reason,
      lastAt: at,
    },
  };

  if (plan.action === "requeue") {
    return withPipelineMetrics(recovered, "running", CONTINUATION_QUEUED_STAGE, {
      [CHECKPOINT_METRICS_KEY]: plan.message?.checkpoint,
    });
  }
  if (plan.action === "hand_to_poller") {
    const batches = readJobAiBatches(metrics).entries;
    return withPipelineMetrics(recovered, "running", AWAITING_AI_STAGE, {
      workerPausedAt: at,
      [AI_BATCHES_METRICS_KEY]: batches,
      aiBatch: batches.filter(isAiBatchPending).at(-1),
      // Present but unreadable makes the poller apply the batches and then fail the job, instead
      // of completing a run whose pull may not have finished.
      [RESUME_MESSAGE_METRICS_KEY]:
        plan.message ?? (plan.resumeUnavailable ? { unavailable: plan.resumeUnavailable } : undefined),
    });
  }
  return withPipelineMetrics(recovered, "failed", STRANDED_STAGE, {
    failedAt: at,
    failedStage: toRecord(metrics.pipeline).stage ?? null,
  });
}

function describeOutcome(plan: StrandedJobPlan): string {
  const verb = { none: "Left alone", hand_to_poller: "Handed to the AI batch poller", requeue: "Re-queued", fail: "Stranded job ended" };
  return `${verb[plan.action]}: ${plan.reason}`;
}

export interface StrandedJobsOptions {
  afterJobId: number;
  limit: number;
  dryRun: boolean;
}

export interface StrandedJobReportItem {
  jobId: number;
  source: string;
  stage: string | null;
  action: StrandedJobAction;
  reason: string;
  startedAt: string;
  lastProgressAt: string;
  minutesSinceProgress: number;
  recoveries: number;
}

export interface StrandedJobsReport {
  dryRun: boolean;
  strandedAfterMinutes: number;
  /** Running jobs older than the threshold in this batch. */
  scanned: number;
  /** Planned actions (`none` = left alone), also in a dry run. */
  byAction: Partial<Record<StrandedJobAction, number>>;
  /** Jobs changed (0 in a dry run). */
  handedToPoller: number;
  requeued: number;
  failed: number;
  /** Jobs that moved on between the scan and the write; nothing was written. */
  movedOn: number;
  /** Stranded jobs with the planned action. */
  jobs: StrandedJobReportItem[];
  /** Older running jobs that are not stranded, and why. */
  leftAlone: StrandedJobReportItem[];
  /** Jobs whose recovery threw; they stay `running` for the next run. */
  errors: Array<{ jobId: number; error: string }>;
  /** Pass as `afterJobId` for the next batch; null when the scan is finished. */
  nextAfterJobId: number | null;
}

export interface StrandedJobsDeps {
  query<R extends Record<string, any>>(sql: string, params?: any[]): Promise<{ rows: R[] }>;
  /** `recoverStrandedIngestionJob` */
  recoverJob(jobId: number, fingerprint: string, metrics: Record<string, unknown>): Promise<string | null>;
  /** `failStrandedIngestionJob` */
  failJob(jobId: number, fingerprint: string, error: string, metrics: Record<string, unknown>): Promise<boolean>;
  /** `enqueueIngestionContinuation` */
  enqueue(message: IngestionJobQueueMessage): Promise<void>;
  strandedAfterMinutes: number;
}

export function parseStrandedJobsBody(raw: unknown): StrandedJobsOptions | string {
  const body = toRecord(raw);
  const afterJobId = body.afterJobId ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterJobId !== "number" || !Number.isSafeInteger(afterJobId) || afterJobId < 0) {
    return "afterJobId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") return "dryRun must be a boolean";
  return { afterJobId, limit, dryRun };
}

type AppliedOutcome = "handedToPoller" | "requeued" | "failed" | "movedOn";

async function applyPlan(
  row: RunningIngestionJobRow,
  plan: StrandedJobPlan,
  now: Date,
  deps: StrandedJobsDeps
): Promise<AppliedOutcome> {
  const jobId = Number(row.jobId);
  const metrics = buildRecoveredMetrics(row, plan, now);
  if (plan.action === "fail") {
    const error = `Stranded ingestion job: ${plan.reason}`;
    return (await deps.failJob(jobId, row.fingerprint, error, metrics)) ? "failed" : "movedOn";
  }

  const fingerprint = await deps.recoverJob(jobId, row.fingerprint, metrics);
  if (fingerprint === null) return "movedOn";
  if (plan.action === "hand_to_poller") return "handedToPoller";

  // The row is written first, so of two sweeps only the one whose write applied enqueues. A crash
  // right here leaves a stranded job again, which the next sweep recovers.
  try {
    await deps.enqueue(plan.message!);
    return "requeued";
  } catch (enqueueError) {
    const cause = enqueueError instanceof Error ? enqueueError.message : String(enqueueError);
    const failure: StrandedJobPlan = {
      ...plan,
      action: "fail",
      reason: `${plan.reason}, but it could not be re-queued: ${cause}`,
      recoveries: plan.recoveries + 1,
    };
    const failedMetrics = buildRecoveredMetrics({ metrics }, failure, now);
    return (await deps.failJob(jobId, fingerprint, `Stranded ingestion job: ${failure.reason}`, failedMetrics))
      ? "failed"
      : "movedOn";
  }
}

/** One batch of running jobs older than the threshold; recovers the stranded ones unless `dryRun`. */
export async function recoverStrandedJobsBatch(
  deps: StrandedJobsDeps,
  options: StrandedJobsOptions
): Promise<StrandedJobsReport> {
  const { rows } = await deps.query<RunningIngestionJobRow>(SELECT_RUNNING_INGESTION_JOBS_SQL, [
    deps.strandedAfterMinutes,
    options.afterJobId,
    options.limit,
  ]);
  const report: StrandedJobsReport = {
    dryRun: options.dryRun,
    strandedAfterMinutes: deps.strandedAfterMinutes,
    scanned: rows.length,
    byAction: {},
    handedToPoller: 0,
    requeued: 0,
    failed: 0,
    movedOn: 0,
    jobs: [],
    leftAlone: [],
    errors: [],
    nextAfterJobId: rows.length === options.limit ? Number(rows[rows.length - 1].jobId) : null,
  };

  for (const row of rows) {
    const jobId = Number(row.jobId);
    try {
      const now = new Date(row.scannedAt);
      const plan = planStrandedJob(row, now, deps.strandedAfterMinutes);
      const stage = toRecord(toRecord(row.metrics).pipeline).stage;
      report.byAction[plan.action] = (report.byAction[plan.action] ?? 0) + 1;
      (plan.action === "none" ? report.leftAlone : report.jobs).push({
        jobId,
        source: row.source,
        stage: typeof stage === "string" ? stage : null,
        action: plan.action,
        reason: plan.reason,
        startedAt: new Date(row.startedAt).toISOString(),
        lastProgressAt: plan.lastProgressAt.toISOString(),
        minutesSinceProgress: plan.minutesSinceProgress,
        recoveries: plan.recoveries,
      });
      if (options.dryRun || plan.action === "none") continue;
      report[await applyPlan(row, plan, now, deps)] += 1;
    } catch (error) {
      report.errors.push({ jobId, error: error instanceof Error ? error.message : String(error) });
      trackException(error, { area: "ingestion-stranded", jobId: String(jobId) });
    }
  }
  return report;
}

/** The timer's run: every batch, folded into one report. */
export async function recoverStrandedJobs(deps: StrandedJobsDeps): Promise<StrandedJobsReport> {
  let total: StrandedJobsReport | null = null;
  let after: number | null = 0;
  for (let batch = 0; after !== null && batch < MAX_SWEEP_BATCHES; batch += 1) {
    const report: StrandedJobsReport = await recoverStrandedJobsBatch(deps, {
      afterJobId: after,
      limit: DEFAULT_BATCH_SIZE,
      dryRun: false,
    });
    after = report.nextAfterJobId;
    if (!total) {
      total = report;
      continue;
    }
    for (const key of ["scanned", "handedToPoller", "requeued", "failed", "movedOn"] as const) total[key] += report[key];
    for (const [action, count] of Object.entries(report.byAction) as Array<[StrandedJobAction, number]>) {
      total.byAction[action] = (total.byAction[action] ?? 0) + count;
    }
    total.jobs.push(...report.jobs);
    total.leftAlone.push(...report.leftAlone);
    total.errors.push(...report.errors);
    total.nextAfterJobId = after;
  }
  return total!;
}
