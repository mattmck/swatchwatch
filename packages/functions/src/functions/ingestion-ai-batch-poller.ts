import { InvocationContext, Timer } from "@azure/functions";
import { registerTimer } from "../lib/background-functions";
import { INGESTION_STORE_CLOSED_STAGE } from "swatchwatch-shared";
import {
  applyAiBatchShadeDetections,
  getIngestionJobById,
  listIngestionJobsAwaitingAiBatch,
  markIngestionJobFailed,
  markIngestionJobSucceeded,
  updateRunningIngestionJobMetrics,
} from "../lib/ingestion-repo";
import {
  downloadBatchFileContent,
  getVisionHexBatchStatus,
  parseVisionHexBatchDetections,
  parseVisionHexBatchInputImages,
  parseVisionHexBatchOutput,
} from "../lib/azure-openai-batch";
import { trackMetric } from "../lib/telemetry";
import { provenanceFromDetection } from "../lib/hex-provenance";
import { isHexSnapEnabled, snapDetectionToImage } from "../lib/hex-snap";
import { loadDetectionImageBytes } from "../lib/detection-image";
import { isBackdropSource } from "../lib/polish-backdrop";
import pLimit = require("p-limit");
import {
  AI_BATCHES_METRICS_KEY,
  CHECKPOINT_METRICS_KEY,
  CONTINUATION_QUEUED_STAGE,
  enqueueIngestionContinuation,
  IngestionAiBatchEntry,
  isAiBatchPending,
  readJobAiBatches,
  readResumeMessageFromMetrics,
  RESUME_MESSAGE_METRICS_KEY,
} from "../lib/ingestion-continuation";
import { appendJobLogEntries, createJobLogEntry } from "../lib/job-log";
import { isFeatureEnabled } from "../lib/feature-flags";
import { readSourceSettings } from "../lib/source-settings";
import { settleBatchedHexes } from "../lib/hex-questions";

const DEFAULT_BATCH_POLL_SCHEDULE = "0 * * * * *";
const DEFAULT_MAX_JOBS_PER_POLL = 10;
/** A poll that keeps throwing fails its job after this long; until then the next poll retries. */
const POLL_FAILURE_GIVE_UP_MS = 60 * 60_000;
/** A batch whose status cannot be read for this long is treated as failed. */
const STATUS_LOOKUP_GIVE_UP_MS = 6 * 60 * 60_000;
/** `metrics` key: when the job's polls started throwing; cleared by the next poll that does not. */
const POLL_FAILING_SINCE_KEY = "aiBatchPollFailingSince";

interface BatchPollerRuntimeConfig {
  enabled: boolean;
  maxJobsPerPoll: number;
}

function parseIntEnv(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

const BATCH_POLL_SCHEDULE =
  process.env.INGESTION_AI_BATCH_POLL_SCHEDULE?.trim() || DEFAULT_BATCH_POLL_SCHEDULE;

function getBatchPollerRuntimeConfig(): BatchPollerRuntimeConfig {
  return {
    enabled: isFeatureEnabled("hexDetectionBatch"),
    maxJobsPerPoll: parseIntEnv(
      process.env.INGESTION_AI_BATCH_MAX_POLL_JOBS,
      DEFAULT_MAX_JOBS_PER_POLL,
      1,
      100
    ),
  };
}

function withPipelineMetrics(
  baseMetrics: Record<string, unknown>,
  status: "running" | "succeeded" | "failed",
  stage: string,
  extra?: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...baseMetrics,
    ...(extra || {}),
    pipeline: {
      status,
      stage,
      updatedAt: new Date().toISOString(),
    },
  };
}

function toRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Append a line to the job's log (the same `metrics.logs` the worker writes), bounded the
 * same way: the start of the run is kept and omitted lines are counted, never dropped silently.
 */
function appendJobLog(
  metrics: Record<string, unknown>,
  level: "debug" | "info" | "warn" | "error",
  msg: string,
  data?: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...metrics,
    logs: appendJobLogEntries(metrics.logs, [createJobLogEntry(level, `[poller] ${msg}`, data)]),
  };
}

function isBatchStillRunning(status: string): boolean {
  return ["validating", "in_progress", "finalizing", "cancelling"].includes(status);
}

/**
 * Re-read the job immediately before a write so a job cancelled (or otherwise finished)
 * while the poller was downloading/applying batch output is never resurrected.
 */
async function shouldApplyJobUpdate(
  jobId: number,
  context: InvocationContext,
  updateType: "success" | "failure" | "continuation"
): Promise<boolean> {
  const latest = await getIngestionJobById(jobId);
  if (!latest || latest.status !== "running") {
    context.log(
      `[ingestion-ai-batch-poller] Skipping ${updateType} update for job ${jobId}: no longer running`
    );
    return false;
  }
  return true;
}

function sumBatchTokenUsage(
  rows: Array<{
    usage: {
      promptTokens: number | null;
      completionTokens: number | null;
      totalTokens: number | null;
    } | null;
  }>
): {
  rowsWithUsage: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
} {
  let rowsWithUsage = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;

  for (const row of rows) {
    const usage = row.usage;
    if (!usage) {
      continue;
    }

    rowsWithUsage += 1;
    if (typeof usage.promptTokens === "number") {
      promptTokens += usage.promptTokens;
    }
    if (typeof usage.completionTokens === "number") {
      completionTokens += usage.completionTokens;
    }
    if (typeof usage.totalTokens === "number") {
      totalTokens += usage.totalTokens;
    }
  }

  return {
    rowsWithUsage,
    promptTokens,
    completionTokens,
    totalTokens,
  };
}

const AI_BATCH_APPLY_TOTAL_KEYS = [
  "processed",
  "applied",
  "appliedHex",
  "skippedNoDetection",
  "noShadeMatch",
  "outputRows",
  "parsedRows",
  "parseErrors",
  "hexSnapped",
  "rowsWithTokenUsage",
  "promptTokens",
  "completionTokens",
  "totalTokens",
  "failedRequests",
] as const;

type AiBatchApplyTotals = Record<(typeof AI_BATCH_APPLY_TOTAL_KEYS)[number], number>;

type ParsedBatchDetections = Awaited<ReturnType<typeof parseVisionHexBatchDetections>>;

/** Palette extractions in flight while snapping one batch's detections. */
const SNAP_CONCURRENCY = 4;

/**
 * `HEX_DETECTION_SNAP_ENABLED` post-processing for a completed batch: re-read the image
 * each row was shown (from the submitted input file, `custom_id → image_url`) and snap the
 * model's hex to its nearest measured palette chip. Stores with a smear of the polish behind the
 * bottle (`lib/polish-backdrop.ts`) are measured with the flag off too. Rows are returned unchanged
 * when the flag is off, the input file cannot be read, a row has no image, or no chip is close enough;
 * problems are logged and never fail the batch.
 */
async function snapBatchDetections(
  detections: ParsedBatchDetections,
  entry: IngestionAiBatchEntry,
  batchId: string,
  source: string,
  context: InvocationContext
): Promise<{ detections: ParsedBatchDetections; hexSnapped: number }> {
  const snapEnabled = isHexSnapEnabled();
  if ((!snapEnabled && !isBackdropSource(source)) || !detections.some((row) => row.detection?.hex)) {
    return { detections, hexSnapped: 0 };
  }

  const inputFileId = typeof entry.inputFileId === "string" ? entry.inputFileId.trim() : "";
  if (!inputFileId) {
    context.warn(`[ingestion-ai-batch-poller] Batch ${batchId} has no inputFileId; detections are not snapped`);
    return { detections, hexSnapped: 0 };
  }

  let images: Map<string, string>;
  try {
    images = parseVisionHexBatchInputImages(await downloadBatchFileContent(inputFileId));
  } catch (error) {
    context.warn(
      `[ingestion-ai-batch-poller] Batch ${batchId} input file ${inputFileId} unavailable; detections are not snapped: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
    return { detections, hexSnapped: 0 };
  }

  let hexSnapped = 0;
  const limit = pLimit(SNAP_CONCURRENCY);
  const snapped = await Promise.all(
    detections.map((row) =>
      limit(async () => {
        if (!row.detection?.hex) return row;
        const imageUrl = images.get(row.customId);
        if (!imageUrl) {
          context.warn(`[ingestion-ai-batch-poller] Batch ${batchId} row ${row.customId} has no input image; not snapped`);
          return row;
        }
        const result = await snapDetectionToImage(row.detection, () => loadDetectionImageBytes(imageUrl), {
          enabled: snapEnabled,
          source,
          label: `batch ${batchId} ${row.customId}`,
          onLog: (level, message, data) => {
            if (level === "warn") context.warn(message, data ?? "");
            else context.log(message, data ?? "");
          },
        });
        if (result.skipped === null) hexSnapped += 1;
        return { ...row, detection: result.detection };
      })
    )
  );

  return { detections: snapped, hexSnapped };
}

/**
 * A job may submit several Azure OpenAI batches. `aiBatchApply` holds the latest applied
 * batch only; `aiBatchApplyTotals` sums every batch applied for the job.
 */
function accumulateAiBatchApplyTotals(
  previous: unknown,
  batchApply: AiBatchApplyTotals
): AiBatchApplyTotals {
  const prior = toRecord(previous);
  const totals = {} as AiBatchApplyTotals;
  for (const key of AI_BATCH_APPLY_TOTAL_KEYS) {
    // Totals written before appliedHex existed only have `applied`; seed from it.
    const priorValue = key === "appliedHex" && !("appliedHex" in prior) ? prior.applied : prior[key];
    totals[key] =
      (typeof priorValue === "number" && Number.isFinite(priorValue) ? priorValue : 0) +
      batchApply[key];
  }
  return totals;
}

function readAiBatchesCompleted(metrics: Record<string, unknown>): number {
  const value = metrics.aiBatchesCompleted;
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

type BatchStatus = Awaited<ReturnType<typeof getVisionHexBatchStatus>>;
type AwaitingJob = Awaited<ReturnType<typeof listIngestionJobsAwaitingAiBatch>>[number];

function withBatchStatus(
  entry: IngestionAiBatchEntry,
  batchStatus: BatchStatus,
  polledAt: string
): IngestionAiBatchEntry {
  return {
    ...entry,
    status: batchStatus.status,
    lastPolledAt: polledAt,
    outputFileId: batchStatus.outputFileId,
    errorFileId: batchStatus.errorFileId,
    requestCounts: batchStatus.requestCounts,
    ...(batchStatus.status === "completed" ? { completedAt: polledAt } : {}),
  };
}

/** Download a completed batch, apply its detections, and fold the results into metrics. */
async function applyCompletedBatch(
  job: AwaitingJob,
  entry: IngestionAiBatchEntry,
  batchStatus: BatchStatus,
  metrics: Record<string, unknown>,
  context: InvocationContext
): Promise<{ metrics: Record<string, unknown>; logContext: Record<string, unknown> }> {
  if (!batchStatus.outputFileId) {
    throw new Error(`Batch ${batchStatus.id} completed without an output file id`);
  }

  const outputJsonl = await downloadBatchFileContent(batchStatus.outputFileId);
  const outputRows = parseVisionHexBatchOutput(outputJsonl);
  // Stamp detections with the deployment / prompt recorded when this batch was submitted.
  // Older entries lack them; parsing then falls back to the echoed model id and PROMPT_VERSION.
  const rawDetections = await parseVisionHexBatchDetections(outputRows, {
    deployment: typeof entry.deployment === "string" ? entry.deployment : null,
    promptVersion: typeof entry.promptVersion === "string" ? entry.promptVersion : null,
  });
  const { detections: parsedDetections, hexSnapped } = await snapBatchDetections(
    rawDetections,
    entry,
    batchStatus.id,
    job.source,
    context
  );
  const tokenUsage = sumBatchTokenUsage(parsedDetections);
  const tokenMetricProperties = {
    source: job.source,
    jobId: String(job.jobId),
    batchId: batchStatus.id,
  };
  trackMetric(
    "hex_detection.batch.rows_with_token_usage",
    tokenUsage.rowsWithUsage,
    tokenMetricProperties
  );
  trackMetric(
    "hex_detection.batch.prompt_tokens",
    tokenUsage.promptTokens,
    tokenMetricProperties
  );
  trackMetric(
    "hex_detection.batch.completion_tokens",
    tokenUsage.completionTokens,
    tokenMetricProperties
  );
  trackMetric(
    "hex_detection.batch.total_tokens",
    tokenUsage.totalTokens,
    tokenMetricProperties
  );

  // A retailer or feed job applies through its listings only and fills detected finishes only
  // (the materializer's fill-only adoption); an unknown metadata.kind throws and fails the job.
  const sourceKind = readSourceSettings(job.sourceMetadata, job.source).kind;
  const applyMetrics = await applyAiBatchShadeDetections(
    job.dataSourceId,
    parsedDetections.map((row) => ({
      externalId: row.customId,
      detectedHex: row.detection?.hex || null,
      detectedFinishes: row.detection?.finishes || null,
      provenance: row.detection ? provenanceFromDetection(row.detection) : null,
    })),
    entry.overwriteDetectedHex,
    { sourceKind }
  );

  // What the model found no color in is not asked again (lib/hex-questions.ts); a failed request may be.
  const unread = parsedDetections.filter((row) => !row.error && row.detection?.foundNone).map((row) => row.customId);
  await settleBatchedHexes(job.dataSourceId, {
    unread,
    settled: parsedDetections.map((row) => row.customId).filter((externalId) => !unread.includes(externalId)),
  });

  const parseErrors = parsedDetections.filter((row) => row.error).length;
  const completionLogs = appendJobLog(
    appendJobLog(metrics, "info", `Batch ${batchStatus.id} completed`, {
      outputRows: outputRows.length,
      parsedRows: parsedDetections.length,
      parseErrors,
    }),
    "info",
    `Applied ${applyMetrics.applied} batch detections`,
    {
      processed: applyMetrics.processed,
      skippedNoDetection: applyMetrics.skippedNoDetection,
      noShadeMatch: applyMetrics.noShadeMatch,
    }
  );

  // Failed requests are in the batch's error file, not its output, so nothing else reports them
  // and the job would otherwise end as a clean success.
  const failedRequests = batchStatus.requestCounts?.failed ?? 0;
  const applyLogs =
    failedRequests > 0
      ? appendJobLog(
          completionLogs,
          "warn",
          `Batch ${batchStatus.id}: ${failedRequests} of ${batchStatus.requestCounts?.total ?? "?"} image requests failed at Azure OpenAI; those shades got no detection`,
          { errorFileId: batchStatus.errorFileId }
        )
      : completionLogs;

  const batchApply: AiBatchApplyTotals = {
    ...applyMetrics,
    outputRows: outputRows.length,
    parsedRows: parsedDetections.length,
    parseErrors,
    hexSnapped,
    rowsWithTokenUsage: tokenUsage.rowsWithUsage,
    promptTokens: tokenUsage.promptTokens,
    completionTokens: tokenUsage.completionTokens,
    totalTokens: tokenUsage.totalTokens,
    failedRequests,
  };

  return {
    metrics: {
      ...applyLogs,
      aiBatchApply: batchApply,
      aiBatchApplyTotals: accumulateAiBatchApplyTotals(metrics.aiBatchApplyTotals, batchApply),
      aiBatchesCompleted: readAiBatchesCompleted(metrics) + 1,
    },
    logContext: {
      batchId: batchStatus.id,
      outputRows: outputRows.length,
      parsedRows: parsedDetections.length,
      applied: applyMetrics.applied,
      hexSnapped,
      noShadeMatch: applyMetrics.noShadeMatch,
      rowsWithTokenUsage: tokenUsage.rowsWithUsage,
      promptTokens: tokenUsage.promptTokens,
      completionTokens: tokenUsage.completionTokens,
      totalTokens: tokenUsage.totalTokens,
    },
  };
}

async function processAwaitingAiBatchJob(
  job: AwaitingJob,
  context: InvocationContext
): Promise<void> {
  const currentJob = await getIngestionJobById(job.jobId);
  if (!currentJob || currentJob.status !== "running") {
    context.log(
      `[ingestion-ai-batch-poller] Skipping job ${job.jobId}: no longer running`
    );
    return;
  }

  // Whatever this poll writes drops an earlier failure; `recordPollError` records a new one.
  let { [POLL_FAILING_SINCE_KEY]: _failingSince, ...metrics } = toRecord(currentJob.metrics);
  const { entries, tracked } = readJobAiBatches(metrics);

  if (entries.length === 0) {
    const message = "Missing aiBatch metadata for awaiting_ai ingestion job";
    const failedMetrics = withPipelineMetrics(
      appendJobLog(metrics, "error", message),
      "failed",
      "awaiting_ai",
      {
        failedAt: new Date().toISOString(),
        failedStage: "awaiting_ai",
      }
    );
    if (!(await shouldApplyJobUpdate(job.jobId, context, "failure"))) {
      return;
    }
    await markIngestionJobFailed(job.jobId, message, failedMetrics);
    context.error(`[ingestion-ai-batch-poller] Job ${job.jobId} failed: ${message}`);
    return;
  }

  // `aiBatch` mirrors the most recently polled batch so existing readers keep working.
  let latestEntry = entries[entries.length - 1];
  const withEntries = (base: Record<string, unknown>): Record<string, unknown> => ({
    ...base,
    aiBatch: latestEntry,
    ...(tracked ? { [AI_BATCHES_METRICS_KEY]: entries } : {}),
  });

  const pendingIndexes = entries.flatMap((entry, index) => (isAiBatchPending(entry) ? [index] : []));
  const polledAt = new Date().toISOString();
  let stillRunning = 0;
  let lastLogContext: Record<string, unknown> = {};
  // The first batch that ended without completing. The job fails after the loop, so later
  // batches that did complete are still applied: their records are already committed.
  let terminalFailure: string | null = null;

  for (const [position, index] of pendingIndexes.entries()) {
    const entry = entries[index];
    let batchStatus: BatchStatus;
    try {
      batchStatus = await getVisionHexBatchStatus(entry.batchId);
    } catch (error) {
      // A transient lookup error (timeout, 5xx) must not fail a long job and orphan its
      // other batches: keep the entry as-is and retry it on the next poll, but not for ever.
      const reason = error instanceof Error ? error.message : String(error);
      const since = typeof entry.lookupFailingSince === "string" ? entry.lookupFailingSince : null;
      if (since && Date.parse(polledAt) - Date.parse(since) >= STATUS_LOOKUP_GIVE_UP_MS) {
        const message = `Azure OpenAI batch ${entry.batchId} status could not be read since ${since}: ${reason}`;
        entries[index] = { ...entry, status: "failed", lastPolledAt: polledAt };
        latestEntry = entries[index];
        terminalFailure ??= message;
        metrics = appendJobLog(metrics, "error", message);
        continue;
      }
      stillRunning += 1;
      entries[index] = { ...entry, lookupFailingSince: since ?? polledAt };
      latestEntry = entries[index];
      // Logged once per run of failures, so it does not push the rest out of the bounded log.
      if (!since) {
        metrics = appendJobLog(metrics, "warn", `Batch ${entry.batchId} status lookup failed; retrying each poll`, {
          error: reason,
        });
      }
      context.warn(
        `[ingestion-ai-batch-poller] Job ${job.jobId} batch ${entry.batchId} status lookup failed: ${reason}`
      );
      continue;
    }
    const previousStatus = entry.status;
    const { lookupFailingSince: _lookupRecovered, ...readEntry } = entry;
    entries[index] = withBatchStatus(readEntry as IngestionAiBatchEntry, batchStatus, polledAt);
    latestEntry = entries[index];

    if (isBatchStillRunning(batchStatus.status)) {
      stillRunning += 1;
      // The poller runs every minute for every pending batch; logging each poll would push
      // the rest of the run out of the bounded job log, so only status changes are logged.
      if (batchStatus.status !== previousStatus) {
        metrics = appendJobLog(metrics, "info", `Batch ${batchStatus.id} is ${batchStatus.status}`, {
          previousStatus,
          requestCounts: batchStatus.requestCounts || undefined,
        });
      }
      context.log(
        `[ingestion-ai-batch-poller] Job ${job.jobId} batch ${batchStatus.id} still ${batchStatus.status}`
      );
      continue;
    }

    if (batchStatus.status !== "completed") {
      const failedMessage = `Azure OpenAI batch ${batchStatus.id} ended with status ${batchStatus.status}`;
      terminalFailure ??= failedMessage;
      metrics = appendJobLog(metrics, "error", failedMessage, {
        outputFileId: batchStatus.outputFileId,
        errorFileId: batchStatus.errorFileId,
      });
      continue;
    }

    const applied = await applyCompletedBatch(job, entry, batchStatus, metrics, context);
    metrics = applied.metrics;
    lastLogContext = applied.logContext;
    context.log(
      `[ingestion-ai-batch-poller] Job ${job.jobId} applied batch ${batchStatus.id}`,
      applied.logContext
    );

    // Persist each applied batch unless the final write follows immediately, so a crash
    // mid-poll does not re-apply batches that already landed.
    // Conditional on status = 'running' so a cancel that lands mid-apply is not overwritten.
    if (position < pendingIndexes.length - 1) {
      const persisted = await updateRunningIngestionJobMetrics(
        job.jobId,
        withPipelineMetrics(withEntries(metrics), "running", "awaiting_ai")
      );
      if (!persisted) {
        context.log(
          `[ingestion-ai-batch-poller] Skipping progress update for job ${job.jobId}: no longer running`
        );
        return;
      }
    }
  }

  // A failure recorded by an earlier poll (a progress write, then a crash before the final
  // write) is no longer pending, so it must be read back from the entries.
  const persistedFailure = entries.find(
    (entry) => !isAiBatchPending(entry) && entry.status !== "completed"
  );
  terminalFailure ??= persistedFailure
    ? `Azure OpenAI batch ${persistedFailure.batchId} ended with status ${persistedFailure.status}`
    : null;

  if (terminalFailure) {
    const failedMetrics = withPipelineMetrics(withEntries(metrics), "failed", "awaiting_ai", {
      failedAt: polledAt,
      failedStage: "awaiting_ai",
    });
    if (!(await shouldApplyJobUpdate(job.jobId, context, "failure"))) {
      return;
    }
    await markIngestionJobFailed(job.jobId, terminalFailure, failedMetrics);
    context.error(`[ingestion-ai-batch-poller] Job ${job.jobId} failed: ${terminalFailure}`);
    return;
  }

  if (stillRunning > 0) {
    await updateRunningIngestionJobMetrics(
      job.jobId,
      withPipelineMetrics(withEntries(metrics), "running", "awaiting_ai")
    );
    return;
  }

  const appliedBatchMetrics = withEntries(metrics);
  const lastBatchId = latestEntry.batchId;

  // The worker stores the next queue message when the paused page was not the last unit
  // of work. A key that is present but unreadable must fail loudly: completing the job
  // would silently truncate an exhaustive run (the bug this hand-off exists to fix).
  const hasResumeMessageKey = metrics[RESUME_MESSAGE_METRICS_KEY] !== undefined;
  const resumeMessage = readResumeMessageFromMetrics(metrics);
  if (hasResumeMessageKey) {
    const invalidReason = !resumeMessage
      ? "is malformed"
      : resumeMessage.jobId !== job.jobId
        ? `targets job ${resumeMessage.jobId}`
        : !resumeMessage.checkpoint
          ? "has no checkpoint"
          : null;
    if (invalidReason) {
      const message = `Cannot continue job ${job.jobId} after batch ${lastBatchId}: stored resume message ${invalidReason}`;
      await failContinuation(job.jobId, appliedBatchMetrics, message, polledAt, context);
      return;
    }
  }

  if (resumeMessage?.checkpoint) {
    const { checkpoint } = resumeMessage;
    const { [RESUME_MESSAGE_METRICS_KEY]: _consumedResumeMessage, ...withoutResumeMessage } =
      appliedBatchMetrics;
    const continuationMetrics = withPipelineMetrics(
      appendJobLog(
        withoutResumeMessage,
        "info",
        `Batch ${lastBatchId} applied; continuation queued at page ${checkpoint.nextPage}`,
        {
          nextPage: checkpoint.nextPage,
          recordOffset: checkpoint.recordOffset,
          pagesCompleted: checkpoint.pagesCompleted,
          recordsProcessed: checkpoint.recordsProcessed,
          continuationCount: checkpoint.continuationCount,
        }
      ),
      "running",
      CONTINUATION_QUEUED_STAGE,
      {
        [CHECKPOINT_METRICS_KEY]: checkpoint,
      }
    );

    // Persist the checkpoint + stage BEFORE enqueueing so a fast-starting worker never
    // sees a stale awaiting_ai stage or an older continuationCount and drops the message.
    // The write is conditional on status = 'running', so a job cancelled while the batches
    // were being applied is neither overwritten nor continued.
    if (!(await updateRunningIngestionJobMetrics(job.jobId, continuationMetrics))) {
      context.log(
        `[ingestion-ai-batch-poller] Skipping continuation for job ${job.jobId}: no longer running`
      );
      return;
    }

    try {
      await enqueueIngestionContinuation(resumeMessage);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const message = `Failed to enqueue continuation for job ${job.jobId} after batch ${lastBatchId}: ${reason}`;
      await failContinuation(job.jobId, continuationMetrics, message, polledAt, context);
      return;
    }

    context.log(
      `[ingestion-ai-batch-poller] Job ${job.jobId} applied batch ${lastBatchId}; continuation ${checkpoint.continuationCount} queued at page ${checkpoint.nextPage}`,
      lastLogContext
    );
    return;
  }

  // A job whose store closed mid-run (the worker recorded `storeClosed` and handed over its
  // pending batches) keeps its store_closed outcome once the batches are applied.
  const completedStage =
    appliedBatchMetrics.storeClosed && typeof appliedBatchMetrics.storeClosed === "object"
      ? INGESTION_STORE_CLOSED_STAGE
      : "completed";
  const completionMetrics = withPipelineMetrics(appliedBatchMetrics, "succeeded", completedStage, {
    workerCompletedAt: polledAt,
  });

  if (!(await shouldApplyJobUpdate(job.jobId, context, "success"))) {
    return;
  }
  await markIngestionJobSucceeded(job.jobId, completionMetrics);
  context.log(
    `[ingestion-ai-batch-poller] Job ${job.jobId} completed from batch ${lastBatchId}`,
    lastLogContext
  );
}

async function failContinuation(
  jobId: number,
  baseMetrics: Record<string, unknown>,
  message: string,
  failedAt: string,
  context: InvocationContext
): Promise<void> {
  const failedMetrics = withPipelineMetrics(
    appendJobLog(baseMetrics, "error", message),
    "failed",
    "continuation_enqueue",
    {
      failedAt,
      failedStage: "continuation_enqueue",
    }
  );
  if (!(await shouldApplyJobUpdate(jobId, context, "failure"))) {
    return;
  }
  await markIngestionJobFailed(jobId, message, failedMetrics);
  context.error(`[ingestion-ai-batch-poller] Job ${jobId} failed: ${message}`);
}

/**
 * A poll threw (database, blob or file download). The job stays `awaiting_ai` for the next poll
 * to retry, and fails only when polls have been throwing for {@link POLL_FAILURE_GIVE_UP_MS}.
 */
async function recordPollError(jobId: number, message: string): Promise<void> {
  const current = await getIngestionJobById(jobId);
  if (!current || current.status !== "running") {
    return;
  }

  const metrics = toRecord(current.metrics);
  const now = new Date();
  const since = typeof metrics[POLL_FAILING_SINCE_KEY] === "string" ? (metrics[POLL_FAILING_SINCE_KEY] as string) : null;

  if (since && now.getTime() - Date.parse(since) >= POLL_FAILURE_GIVE_UP_MS) {
    const failedMetrics = withPipelineMetrics(metrics, "failed", "awaiting_ai", {
      failedAt: now.toISOString(),
      failedStage: "awaiting_ai",
    });
    await markIngestionJobFailed(jobId, message, appendJobLog(failedMetrics, "error", message));
    return;
  }

  const retrying = {
    ...(since ? metrics : appendJobLog(metrics, "warn", `Poll failed; retrying for up to an hour: ${message}`)),
    [POLL_FAILING_SINCE_KEY]: since ?? now.toISOString(),
  };
  await updateRunningIngestionJobMetrics(jobId, withPipelineMetrics(retrying, "running", "awaiting_ai"));
}

async function ingestionAiBatchPoller(
  _timer: Timer,
  context: InvocationContext
): Promise<void> {
  const runtimeConfig = getBatchPollerRuntimeConfig();

  if (!runtimeConfig.enabled) {
    context.log(
      "[ingestion-ai-batch-poller] Skipping run because HEX_DETECTION_BATCH_ENABLED is false"
    );
    return;
  }

  const awaitingJobs = await listIngestionJobsAwaitingAiBatch(runtimeConfig.maxJobsPerPoll);
  if (awaitingJobs.length === 0) {
    context.log("[ingestion-ai-batch-poller] No awaiting_ai jobs found");
    return;
  }

  context.log(
    `[ingestion-ai-batch-poller] Processing ${awaitingJobs.length} awaiting_ai job(s), maxJobsPerPoll=${runtimeConfig.maxJobsPerPoll}`
  );

  for (const job of awaitingJobs) {
    try {
      await processAwaitingAiBatchJob(job, context);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      context.error(
        `[ingestion-ai-batch-poller] Error processing job ${job.jobId}: ${message}`,
        error
      );

      // With the database down this throws too; the other jobs are still polled.
      try {
        await recordPollError(job.jobId, message);
      } catch (recordError) {
        context.error(`[ingestion-ai-batch-poller] Could not record the error on job ${job.jobId}`, recordError);
      }
    }
  }
}

registerTimer("ingestion-ai-batch-poller", {
  schedule: BATCH_POLL_SCHEDULE,
  runOnStartup: false,
  handler: ingestionAiBatchPoller,
});
