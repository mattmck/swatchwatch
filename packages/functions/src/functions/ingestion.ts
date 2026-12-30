import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  BulkIngestionRequest,
  BulkIngestionResponse,
  ConnectorProtocol,
  IngestionJobListResponse,
  IngestionJobRecord,
  IngestionJobRunRequest,
  IngestionJobRunResponse,
  INGESTION_STORE_CLOSED_STAGE,
} from "swatchwatch-shared";
import { saveConnectorRawSnapshot } from "../lib/connector-raw-storage";
import { withAdmin } from "../lib/auth";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { parseIdText, searchText } from "../lib/polish-request";
import { trackEvent } from "../lib/telemetry";
import { getQueueStats, purgeQueue } from "../lib/queue-management";
import {
  cancelIngestionJob,
  cancelIngestionJobsWaitingForMessage,
  createIngestionJob,
  ensureDataSourceByName,
  type DataSourceRecord,
  ensureSupportedShopifyDataSources,
  getDataSourceByName,
  getGlobalSettings,
  getIngestionJobById,
  getIngestionJobForClaim,
  listDataSources,
  listDataSourcesWithSettings,
  admitIngestionJob,
  listIngestionJobs,
  markIngestionJobFailed,
  markIngestionJobRunning,
  markIngestionJobStoreClosed,
  trackIngestionStoreClosed,
  markIngestionJobSucceeded,
  materializeHoloTacoRecords,
  materializeMakeupApiRecords,
  updateDataSourceSettings,
  updateIngestionJobMetrics,
  updateGlobalSettings,
  loadStoredNameColors,
  upsertExternalProducts,
} from "../lib/ingestion-repo";
import {
  partitionBlockedSources,
  partitionDisabledSources,
  refuseIfDisabled,
  sourceBlockedReason,
} from "../lib/ingestion-run-guard";


import {
  AI_BATCHES_METRICS_KEY,
  CHECKPOINT_METRICS_KEY,
  CONTINUATION_QUEUED_STAGE,
  enqueueIngestionContinuation,
  getMaxInFlightAiBatches,
  getWorkerTimeBudgetMs,
  INGESTION_JOB_QUEUE_NAME,
  IngestionAiBatchEntry,
  IngestionCheckpoint,
  IngestionJobQueueMessage,
  IngestionJobRequest,
  isAiBatchPending,
  readAiBatchesFromMetrics,
  readCheckpointFromMetrics,
  RESUME_MESSAGE_METRICS_KEY,
  sendIngestionQueueMessage,
} from "../lib/ingestion-continuation";
import {
  CATALOG_SNAPSHOT_METRICS_KEY,
  createIngestionCatalogCache,
  readCatalogSnapshotFromMetrics,
} from "../lib/ingestion-catalog-cache";
import { JobLogger } from "../lib/job-logger";
import {
  buildBulkRunRequest,
  buildRequestedMetrics,
  DEFAULT_MAX_RECORDS,
  DEFAULT_PAGE,
  DEFAULT_PAGE_SIZE,
  DEFAULT_SEARCH_TERM,
  JOB_REQUEST_METRICS_KEY,
  JOB_TYPE_CONNECTOR_VERIFY,
  MAX_PAGE_SIZE,
  withPipelineMetrics,
} from "../lib/ingestion-job-request";
import { markExternalProductsMissing, markListingsUnlisted } from "../lib/listing-freshness";
import { transaction } from "../lib/db";
import { isStoreClosedError, type StoreClosedError } from "../lib/connectors/store-closed";
import { isFeatureEnabled } from "../lib/feature-flags";
import {
  ConnectorCheckpointSupersededError,
  ProductConnector,
  SOURCE_PROTOCOL_MAP,
  SupportedConnectorSource,
  SUPPORTED_SOURCES,
} from "../lib/connectors/types";
import { materializesShadeProducts } from "../lib/connectors/registry";
import {
  createConnector,
  hasRunnableConnector,
  isRunnableConnectorSource,
  isSupportedSource,
} from "../lib/connectors/factories";

// Re-exported for tests that build connectors through the ingestion module.
export { createConnector, createConnectorForProtocol } from "../lib/connectors/factories";
import {
  planSourceImageWork,
  readIngestionSwitches,
  readSourceSettings,
  type SourceSettings,
} from "../lib/source-settings";

const DEFAULT_RECENT_DAYS = 120;
const MAX_RECORDS = 200;
const MAX_RECENT_DAYS = 3650;
const MAX_BULK_SOURCES = SUPPORTED_SOURCES.length;
const MAX_CANCEL_REASON_LENGTH = 500;
// Queue bindings resolve this to the AzureWebJobsStorage app setting.

export { INGESTION_JOB_QUEUE_NAME, type IngestionJobQueueMessage };
const DEFAULT_HEX_BATCH_MIN_IMAGES = 5;
// Records persisted per unit of work when hex detection runs synchronously (one AI call +
// HEX_DETECTION_DELAY_MS per record). Small enough that a hard kill loses little work.
const INGESTION_SYNC_CHUNK_SIZE = 10;
// Bounded so that if batch submission fails and the materializer falls back to synchronous
// detection, one chunk (uploads + ~3.5s per AI call) still fits well inside functionTimeout.
const INGESTION_BATCH_CHUNK_SIZE = 50;
/** Set once batch submission has failed for a job; later chunks use synchronous detection. */
const HEX_BATCH_DEGRADED_METRICS_KEY = "hexBatchDegraded";
// Key in metrics_json holding the worker's separated persistence/materialization totals so
// a continuation can keep summing them (the flattened top-level keys overlap, e.g. `skipped`).
const WORKER_TOTALS_METRICS_KEY = "workerTotals";
const CONTINUATION_ENQUEUE_STAGE = "continuation_enqueue";
// Per-invocation keys that must not be carried into a continuation's metrics.
const NON_CARRIED_METRIC_KEYS = new Set(["logs", "pipeline", RESUME_MESSAGE_METRICS_KEY]);


interface HexBatchRuntimeConfig {
  enabled: boolean;
  minImages: number;
}

// Supported sources are now derived from seed_data_sources.sql
// Run "npm run generate:types" to regenerate after adding new sources

type NormalizedIngestionJobRequest = IngestionJobRequest;

function clampInt(
  value: unknown,
  fallback: number,
  minValue: number,
  maxValue: number
): number {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(maxValue, Math.max(minValue, parsed));
}

function getHexBatchRuntimeConfig(): HexBatchRuntimeConfig {
  return {
    enabled: isFeatureEnabled("hexDetectionBatch"),
    minImages: clampInt(
      process.env.HEX_DETECTION_BATCH_MIN_IMAGES,
      DEFAULT_HEX_BATCH_MIN_IMAGES,
      1,
      1000
    ),
  };
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

const ADDITIVE_METRIC_KEYS = new Set([
  "processed",
  "inserted",
  "updated",
  "skipped",
  "variantRowsProcessed",
  "brandsCreated",
  "shadesCreated",
  "hexOverwritten",
  "imageCandidates",
  "imageUploads",
  "imageUploadFailures",
  "additionalImagesUploaded",
  "imagesReused",
  "imagesSkippedByCap",
  "swatchesLinked",
  "gallerySwatchesPruned",
  "galleryNearDuplicatesSkipped",
  "galleryOverCapSkipped",
  "hexDetected",
  "hexDetectionFailures",
  "hexDetectionSkipped",
  "hexDetectionSkippedUnchanged",
  "hexDetectionSkippedAsked",
  "hexDetectionSkippedCategory",
  "hexSnapped",
  "hexDetectionPromptTokens",
  "hexDetectionCompletionTokens",
  "hexDetectionTotalTokens",
  "batchRequestsQueued",
  "applied",
  "skippedNoDetection",
  "noShadeMatch",
  "ambiguousShadesSkipped",
  "brandStoreShadesMoved",
  "brandStoreShadesRenamed",
  "brandStoreShadesMerged",
  "brandStoreCorrectionsSkipped",
]);

/**
 * Merge per-page metric objects while only summing known additive counters.
 * Non-additive values are overwritten by the latest incoming page metrics.
 */
function mergeMetrics(
  target: Record<string, unknown>,
  incoming: Record<string, unknown> | null | undefined
): Record<string, unknown> {
  if (!incoming) {
    return target;
  }

  for (const [key, value] of Object.entries(incoming)) {
    const currentValue = target[key];
    if (
      ADDITIVE_METRIC_KEYS.has(key) &&
      typeof currentValue === "number" &&
      typeof value === "number"
    ) {
      target[key] = currentValue + value;
      continue;
    }
    target[key] = value;
  }

  return target;
}

function asFinitePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return null;
}

function getExhaustiveStopReason(
  pageResult: Awaited<ReturnType<ProductConnector["pullProducts"]>>,
  currentPage: number
): string | null {
  if (pageResult.records.length === 0) {
    return "empty page";
  }

  const metadata = pageResult.metadata ?? {};
  if (metadata.hasMore === false) {
    return "metadata.hasMore=false";
  }

  const sourcePageCount = asFinitePositiveNumber(metadata.sourcePageCount);
  if (sourcePageCount !== null && currentPage >= sourcePageCount) {
    return `sourcePageCount=${sourcePageCount}`;
  }

  if (
    Object.prototype.hasOwnProperty.call(metadata, "nextPage") &&
    (metadata.nextPage === null || metadata.nextPage === false || metadata.nextPage === "")
  ) {
    return "metadata.nextPage absent";
  }

  return null;
}

export type IngestionResumeDecision =
  | { action: "drop"; reason: string }
  | { action: "start"; checkpoint: IngestionCheckpoint | null; source: "fresh" | "message" | "database" };

/** True when `a` points at a later position in the source than `b`. */
function isCheckpointAhead(a: IngestionCheckpoint, b: IngestionCheckpoint): boolean {
  if (a.nextPage !== b.nextPage) {
    return a.nextPage > b.nextPage;
  }
  return a.recordOffset > b.recordOffset;
}

/**
 * Decide where a queue message should start, given the checkpoint it carries and the one
 * persisted on the job row. Queue delivery is at-least-once and a killed invocation is
 * redelivered unchanged, so a message may be a duplicate or out of date.
 *
 * `continuationCount` identifies the hand-off generation (a message with no checkpoint is
 * generation 0). The worker persists the incremented count to the DB *before* it enqueues
 * the next continuation, so:
 *
 * - DB count > message count: a newer continuation already exists; this message is stale.
 *   Drop it so two invocations never process the same job.
 * - DB count == message count: this is the current message, possibly redelivered after a
 *   kill. The worker saves progress to the DB after every chunk, so resume from whichever
 *   checkpoint is further along (the DB wins ties).
 * - DB count < message count: the DB write was lost; trust the message.
 * - Neither has a checkpoint: a fresh job; start from the request's first page.
 */
export function resolveIngestionResumePoint(
  messageCheckpoint: IngestionCheckpoint | null | undefined,
  dbCheckpoint: IngestionCheckpoint | null | undefined
): IngestionResumeDecision {
  const messageCount = messageCheckpoint?.continuationCount ?? 0;
  const dbCount = dbCheckpoint?.continuationCount ?? 0;

  if (dbCheckpoint && dbCount > messageCount) {
    return {
      action: "drop",
      reason: `stale continuation ${messageCount}; job is already at continuation ${dbCount}`,
    };
  }

  if (!dbCheckpoint || dbCount < messageCount) {
    return messageCheckpoint
      ? { action: "start", checkpoint: messageCheckpoint, source: "message" }
      : { action: "start", checkpoint: null, source: "fresh" };
  }

  if (messageCheckpoint && isCheckpointAhead(messageCheckpoint, dbCheckpoint)) {
    return { action: "start", checkpoint: messageCheckpoint, source: "message" };
  }
  return { action: "start", checkpoint: dbCheckpoint, source: "database" };
}

function toMetricsRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

/** The job's `metrics.pipeline.stage` (e.g. `awaiting_ai`), or null when unset or blank. */
export function getPipelineStage(metrics: Record<string, unknown> | undefined): string | null {
  if (!metrics || typeof metrics !== "object") {
    return null;
  }

  const pipeline = metrics.pipeline;
  if (!pipeline || typeof pipeline !== "object") {
    return null;
  }

  const stage = (pipeline as Record<string, unknown>).stage;
  return typeof stage === "string" && stage.trim().length > 0 ? stage : null;
}

async function enqueueIngestionJob(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log(`POST /api/ingestion/jobs by admin user ${userId}`);

  let body: Partial<IngestionJobRunRequest>;
  try {
    body = ((await request.json()) ?? {}) as Partial<IngestionJobRunRequest>;
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }

  const sourceInput = typeof body.source === "string" ? body.source.trim() : "";
  if (!sourceInput) {
    return { status: 400, jsonBody: { error: "source is required" } };
  }
  if (!isSupportedSource(sourceInput)) {
    return {
      status: 400,
      jsonBody: {
        error: `Unsupported source '${sourceInput}'. Supported: ${SUPPORTED_SOURCES.join(", ")}`,
      },
    };
  }

  const normalizedRequest: NormalizedIngestionJobRequest = {
    source: sourceInput,
    page: clampInt(body.page, DEFAULT_PAGE, 1, 50),
    pageSize: clampInt(body.pageSize, DEFAULT_PAGE_SIZE, 1, MAX_PAGE_SIZE),
    maxRecords: clampInt(body.maxRecords, DEFAULT_MAX_RECORDS, 1, MAX_RECORDS),
    materializeToInventory: body.materializeToInventory !== false,
    detectHexFromImage: body.detectHexFromImage !== false,
    detectHexOnSuspiciousOnly: body.detectHexOnSuspiciousOnly === true,
    overwriteDetectedHex: body.overwriteDetectedHex === true,
    collectTrainingData: body.collectTrainingData === true,
    exhaustive: body.exhaustive === true,
    recentDays:
      body.recentDays === null || body.recentDays === undefined
        ? undefined
        : clampInt(body.recentDays, DEFAULT_RECENT_DAYS, 1, MAX_RECENT_DAYS),
    searchTerm:
      typeof body.searchTerm === "string" && body.searchTerm.trim().length > 0
        ? searchText(body.searchTerm) || DEFAULT_SEARCH_TERM
        : DEFAULT_SEARCH_TERM,
  };

  const requestedMetrics = buildRequestedMetrics(normalizedRequest, userId);
  const queuedAt = new Date().toISOString();

  let jobId: number | null = null;

  try {
    const source = await ensureDataSourceByName(normalizedRequest.source);
    if (!source) {
      return {
        status: 404,
        jsonBody: { error: `Data source '${normalizedRequest.source}' not found in data_source table` },
      };
    }
    // After provisioning: a pending Shopify source is auto-created disabled and must be refused too.
    const disabledResponse = refuseIfDisabled(normalizedRequest.source, source);
    if (disabledResponse) {
      return disabledResponse;
    }

    const queuedMetrics = withPipelineMetrics(requestedMetrics, "queued", "queued", {
      queuedAt,
      queueName: INGESTION_JOB_QUEUE_NAME,
    });

    const job = await createIngestionJob(
      source.dataSourceId,
      JOB_TYPE_CONNECTOR_VERIFY,
      queuedMetrics,
      "queued"
    );
    jobId = job.jobId;

    const queueMessage: IngestionJobQueueMessage = {
      jobId: job.jobId,
      userId,
      queuedAt,
      request: normalizedRequest,
      requestedMetrics,
    };

    // Sent here rather than through an output binding, which is sent after the handler returns: a
    // failed send would leave the job queued with no message (#668).
    await sendIngestionQueueMessage(queueMessage);

    const queuedJob = await getIngestionJobById(job.jobId);
    if (!queuedJob) {
      return {
        status: 500,
        jsonBody: { error: `Ingestion job ${job.jobId} queued but could not be loaded` },
      };
    }

    return {
      status: 202,
      jsonBody: { job: queuedJob } satisfies IngestionJobRunResponse,
    };
  } catch (error: unknown) {
    const message = getErrorMessage(error);
    context.error("Ingestion job enqueue failed:", error);

    if (jobId !== null) {
      try {
        const failedMetrics = withPipelineMetrics(requestedMetrics, "failed", "queue_enqueue_failed", {
          queuedAt,
          queueName: INGESTION_JOB_QUEUE_NAME,
          failedAt: new Date().toISOString(),
        });
        await markIngestionJobFailed(jobId, message, failedMetrics);
        const failedJob = await getIngestionJobById(jobId);
        if (failedJob) {
          return {
            status: 500,
            jsonBody: { error: "Failed to enqueue ingestion job", job: failedJob, requestId: context.invocationId },
          };
        }
      } catch (markFailedError) {
        context.error("Failed to update ingestion job failure status:", markFailedError);
      }
    }

    return internalServerError(context, error, "Failed to enqueue ingestion job", "ingestion.enqueue");
  }
}

/**
 * Ends a job whose connector found the store closed: `succeeded`, stage `store_closed`, the
 * reason in `metrics.storeClosed` and the job log, and `ingestion.store_closed` (never
 * `ingestion.job_failed`). If even that write fails the message is not retried into a failure:
 * the error is logged and the job is left for the admin to see.
 */
/** `metrics.storeClosed`: why and where the store was found closed. */
function buildStoreClosedMetrics(error: StoreClosedError, stage: string): Record<string, unknown> {
  return {
    reason: error.reason,
    httpStatus: error.httpStatus,
    url: error.url,
    detail: error.detail,
    detectedAt: new Date().toISOString(),
    detectedStage: stage,
  };
}

function storeClosedEventDetails(error: StoreClosedError) {
  return { source: error.source, reason: error.reason, httpStatus: error.httpStatus, detail: error.detail };
}

function logStoreClosed(logger: JobLogger, jobId: number, error: StoreClosedError, stage: string): void {
  logger.warn(`Job ${jobId} stopped: ${error.message}. Nothing more is pulled or written for this run; the next run tries again.`, {
    source: error.source,
    reason: error.reason,
    httpStatus: error.httpStatus,
    url: error.url,
    ...(error.detail ? { detail: error.detail } : {}),
    stage,
  });
}

async function finishStoreClosedJob(
  payload: IngestionJobQueueMessage,
  requestedMetrics: Record<string, unknown>,
  stage: string,
  logger: JobLogger,
  error: StoreClosedError
): Promise<void> {
  logStoreClosed(logger, payload.jobId, error, stage);
  try {
    const storeClosed = buildStoreClosedMetrics(error, stage);
    logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "succeeded", INGESTION_STORE_CLOSED_STAGE, {
      queuedAt: payload.queuedAt,
      workerCompletedAt: storeClosed.detectedAt,
      storeClosed,
    }));
    await logger.write((metrics) =>
      markIngestionJobStoreClosed(payload.jobId, storeClosedEventDetails(error), metrics)
    );
  } catch (markError) {
    logger.error("Failed to record the store-closed outcome", {
      originalError: error.message,
      markError: getErrorMessage(markError),
    });
  }
  await logger.dispose();
}

/** Runs one ingestion queue message within the worker time budget, checkpointing and enqueuing a continuation when it is spent. */
export async function processIngestionJobQueueMessage(
  payload: IngestionJobQueueMessage,
  context: InvocationContext
): Promise<void> {
  // Wall-clock budget for this invocation; when spent, checkpoint and hand off to a
  // continuation message so the Consumption plan's hard timeout never kills the job.
  const invocationStartedAt = Date.now();
  const timeBudgetMs = getWorkerTimeBudgetMs();
  const requestedMetrics = {
    ...(payload.requestedMetrics || buildRequestedMetrics(payload.request, payload.userId)),
    // The whole request, so the stranded-job sweep can rebuild this job's queue message (#630).
    [JOB_REQUEST_METRICS_KEY]: payload.request,
  };
  const hexBatchConfig = getHexBatchRuntimeConfig();
  let stage = "worker_started";
  // True once this invocation has marked the job running. Until then the row may belong to a
  // finished run, the AI batch poller or a newer continuation, so nothing here may write to it.
  let ownsJobRow = false;

  // Periodic flushes start only when the row is ours (`startPeriodicFlush` below).
  const logger = new JobLogger({
    jobId: payload.jobId,
    context,
    baseMetrics: withPipelineMetrics(requestedMetrics, "running", stage, {
      queuedAt: payload.queuedAt,
      queueName: INGESTION_JOB_QUEUE_NAME,
      workerStartedAt: new Date().toISOString(),
    }),
  });

  try {
    logger.info(`Job ${payload.jobId} worker started`, {
      source: payload.request.source,
      searchTerm: payload.request.searchTerm,
      maxRecords: payload.request.maxRecords,
      hexBatchEnabled: hexBatchConfig.enabled,
      hexBatchMinImages: hexBatchConfig.minImages,
      continuationCount: payload.checkpoint?.continuationCount ?? 0,
      timeBudgetMs,
    });

    // Messages that are ignored never write to the job row: it belongs to someone else
    // (a finished job, the AI batch poller, or a newer continuation).
    const claimable = await getIngestionJobForClaim(payload.jobId);
    if (!claimable) {
      logger.warn(`Job ${payload.jobId} not found in database, ignoring queue message`);
      await logger.dispose({ flush: false });
      return;
    }

    const { job: existingJob, fingerprint } = claimable;
    if (existingJob.status === "succeeded" || existingJob.status === "cancelled") {
      logger.info(`Job ${payload.jobId} already ${existingJob.status}, ignoring queue message`);
      await logger.dispose({ flush: false });
      return;
    }

    if (existingJob.status === "failed") {
      logger.info(`Job ${payload.jobId} already failed, ignoring queue message`);
      await logger.dispose({ flush: false });
      return;
    }

    const existingStage = getPipelineStage(existingJob.metrics);
    if (existingJob.status === "running" && existingStage === "awaiting_ai") {
      logger.info(
        `Job ${payload.jobId} is waiting for Azure OpenAI batch completion, ignoring queue message`
      );
      await logger.dispose({ flush: false });
      return;
    }

    const existingMetrics = toMetricsRecord(existingJob.metrics);
    const resumeDecision = resolveIngestionResumePoint(
      payload.checkpoint,
      readCheckpointFromMetrics(existingMetrics)
    );
    if (resumeDecision.action === "drop") {
      logger.info(`Job ${payload.jobId} ignoring queue message: ${resumeDecision.reason}`);
      await logger.dispose({ flush: false });
      return;
    }

    const startCheckpoint = resumeDecision.checkpoint;
    if (startCheckpoint) {
      // Continuation: carry metrics written by earlier invocations (and the AI batch poller,
      // e.g. aiBatchApplyTotals) plus their logs, so the job row describes the whole job.
      const carriedMetrics: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(existingMetrics)) {
        if (!NON_CARRIED_METRIC_KEYS.has(key)) {
          carriedMetrics[key] = value;
        }
      }
      logger.restoreEntries(existingMetrics.logs);
      logger.updateBaseMetrics({
        ...carriedMetrics,
        ...withPipelineMetrics(requestedMetrics, "running", stage, {
          queuedAt: payload.queuedAt,
          queueName: INGESTION_JOB_QUEUE_NAME,
          workerStartedAt: new Date().toISOString(),
          [CHECKPOINT_METRICS_KEY]: startCheckpoint,
        }),
      });
      logger.info(`Job ${payload.jobId} resuming from checkpoint`, {
        ...startCheckpoint,
        checkpointSource: resumeDecision.source,
      });
    }

    // Without a checkpoint too, and before the claim replaces the row's metrics: a worker that stopped in
    // its first chunk may have submitted a batch already.
    const submittedBatches = readAiBatchesFromMetrics(existingMetrics);
    if (submittedBatches.length > 0) logger.updateBaseMetrics({ [AI_BATCHES_METRICS_KEY]: submittedBatches });

    const claimed = await logger.write((metrics) => markIngestionJobRunning(payload.jobId, metrics, fingerprint));
    if (!claimed) {
      // The row changed since it was read: the sweep recovered the job, it was cancelled, or a
      // killed invocation's last write arrived. Redelivery decides again from the new row, so this
      // is not a silent return: in the last case no other message would finish the job.
      throw new Error(`Job ${payload.jobId} changed before it could be claimed; the message is redelivered`);
    }
    ownsJobRow = true;
    logger.startPeriodicFlush();

    // Source lookup
    stage = "source_lookup";
    logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "running", stage, {
      queuedAt: payload.queuedAt,
    }));
    context.log(`Job ${payload.jobId} looking up data source: ${payload.request.source}`);

    const source = await getDataSourceByName(payload.request.source);
    if (!source) {
      throw new Error(`Data source '${payload.request.source}' not found in data_source table`);
    }
    // A source marked known-blocked after this job was queued stops here, before any pull.
    const blockedReason = sourceBlockedReason(source);
    if (blockedReason) {
      stage = "source_blocked";
      logger.warn(`Job ${payload.jobId} not run: source ${source.name} is known-blocked (${blockedReason})`);
      throw new Error(`Source ${source.name} is known-blocked (${blockedReason}); the job was not run`);
    }
    // A source disabled after this job was queued stops here, before any connector pull.
    if (source.enabled === false) {
      stage = "source_disabled";
      logger.warn(`Job ${payload.jobId} not run: source ${source.name} is disabled`);
      throw new Error(`Source ${source.name} is disabled; the job was not run`);
    }
    // Source kind, image permission and connector keys, read once per job (lib/source-settings.ts).
    const sourceSettings = readSourceSettings(source.metadata, source.name);
    // Permission (`imagesPermitted`) and the admin switches (`metadata.ingestion.downloadImages`
    // / `detectHex`) together decide whether this job stores images and runs AI hex detection.
    const ingestionSwitches = readIngestionSwitches(source.metadata);
    const imageWork = planSourceImageWork({
      imagesPermitted: sourceSettings.imagesPermitted,
      switches: ingestionSwitches,
      requestDetectHex: payload.request.detectHexFromImage,
    });
    logger.info(`Found data source`, {
      dataSourceId: source.dataSourceId,
      baseUrl: source.baseUrl,
      sourceKind: sourceSettings.kind,
      imagesPermitted: sourceSettings.imagesPermitted,
      downloadImages: ingestionSwitches.downloadImages,
      detectHex: ingestionSwitches.detectHex,
      storeImages: imageWork.storeImages,
      detectHexFromImage: imageWork.detectHexFromImage,
    });
    // A retailer or feed only fills empty catalog data: never overwrite detected hexes, so the
    // AI batch submission and the poller's apply step (which read this flag) inherit it too.
    const overwriteDetectedHex =
      sourceSettings.kind === "brand" ? payload.request.overwriteDetectedHex : false;

    // Connector pull
    stage = "connector_pull";
    logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "running", stage, {
      queuedAt: payload.queuedAt,
      sourceBaseUrl: source.baseUrl,
    }));
    logger.info(`Pulling products from ${payload.request.source}`, {
      searchTerm: payload.request.searchTerm,
      page: startCheckpoint?.nextPage ?? payload.request.page,
      recordOffset: startCheckpoint?.recordOffset ?? 0,
      pageSize: payload.request.pageSize,
      maxRecords: payload.request.maxRecords,
      recentDays: payload.request.recentDays,
    });

    const connector = createConnector(payload.request.source, source.baseUrl, sourceSettings);
    // One catalog download per job, reused across pages and continuation invocations.
    const catalogCache = createIngestionCatalogCache({
      jobId: payload.jobId,
      source: payload.request.source,
      snapshot:
        payload.request.savedListings ?? (startCheckpoint ? readCatalogSnapshotFromMetrics(existingMetrics) : null),
      snapshotOnly: payload.request.savedListings !== undefined,
      onSnapshotSaved: (snapshot) =>
        logger.updateBaseMetrics({ [CATALOG_SNAPSHOT_METRICS_KEY]: snapshot }),
      log: (level, message, data) =>
        level === "warn" ? logger.warn(message, data) : logger.info(message, data),
    });

    const EXHAUSTIVE_PAGE_LIMIT = 500;
    // Totals from earlier invocations; the flattened top-level metrics can't be split back
    // into persistence vs materialization counters, so they are persisted separately.
    const priorTotals = startCheckpoint
      ? toMetricsRecord(existingMetrics[WORKER_TOTALS_METRICS_KEY])
      : {};
    let connectorMetadata: Record<string, unknown> = {};
    const persistenceMetricsAggregate: Record<string, unknown> = toMetricsRecord(priorTotals.persistence);
    // Listing freshness runs once per job, on the first pull that reports a catalog: a fresh
    // start's download (Shopify, feeds), or the pull that finds a crawl complete (sitemap), which
    // may be in a continuation. An earlier invocation's run is in the carried persistence totals.
    let listingFreshnessDone = typeof persistenceMetricsAggregate.listingsMarkedMissing === "number";
    let materializationMetricsAggregate: Record<string, unknown> | null =
      priorTotals.materialization ? toMetricsRecord(priorTotals.materialization) : null;
    let totalRecordsProcessed = startCheckpoint?.recordsProcessed ?? 0;
    let hexBatchDegraded = startCheckpoint
      ? existingMetrics[HEX_BATCH_DEGRADED_METRICS_KEY] === true
      : false;
    // Hex batches submitted so far (including by earlier invocations). Their records are
    // already committed, so the worker keeps going and the poller applies each batch.
    const aiBatches: IngestionAiBatchEntry[] = readAiBatchesFromMetrics(existingMetrics);
    const addAiBatch = (batch: Record<string, unknown> & { batchId: string }): void => {
      if (aiBatches.some(({ batchId }) => batchId === batch.batchId)) return;
      aiBatches.push({ ...batch, status: "submitted", overwriteDetectedHex: batch.overwriteDetectedHex === true });
      logger.updateBaseMetrics({ [AI_BATCHES_METRICS_KEY]: aiBatches });
    };
    const maxInFlightAiBatches = getMaxInFlightAiBatches();

    // Position of the next unprocessed record; persisted after every chunk.
    let checkpoint: IngestionCheckpoint = startCheckpoint ?? {
      nextPage: payload.request.page,
      recordOffset: 0,
      pagesCompleted: 0,
      recordsProcessed: 0,
      continuationCount: 0,
      updatedAt: new Date().toISOString(),
    };

    const buildCumulativeMetrics = (): Record<string, unknown> => ({
      ...requestedMetrics,
      ...connectorMetadata,
      ...persistenceMetricsAggregate,
      ...(materializationMetricsAggregate || {}),
      recordsProcessed: totalRecordsProcessed,
    });

    const buildWorkerTotals = (): Record<string, unknown> => {
      // aiBatch is per-batch state owned by the poller once submitted; never replay it.
      const { aiBatch: _aiBatch, ...materialization } = materializationMetricsAggregate ?? {};
      return { persistence: { ...persistenceMetricsAggregate }, materialization };
    };

    // Hand the job to the AI batch poller: it applies every pending batch, then enqueues
    // `resumeMessage` (more work remains) or completes the job (null).
    const pauseForAiBatches = async (
      resumeMessage: IngestionJobQueueMessage | null,
      latestAiBatch?: Record<string, unknown>
    ): Promise<void> => {
      stage = "awaiting_ai";
      const pending = aiBatches.filter(isAiBatchPending);
      const awaitingAiMetrics = {
        ...buildCumulativeMetrics(),
        [CHECKPOINT_METRICS_KEY]: checkpoint,
        [WORKER_TOTALS_METRICS_KEY]: buildWorkerTotals(),
        [AI_BATCHES_METRICS_KEY]: aiBatches,
        // The poller enqueues this after applying the batches; absent means the job is done.
        [RESUME_MESSAGE_METRICS_KEY]: resumeMessage ?? undefined,
      };

      logger.updateBaseMetrics(
        withPipelineMetrics(awaitingAiMetrics, "running", stage, {
          queuedAt: payload.queuedAt,
          workerPausedAt: new Date().toISOString(),
          ...(latestAiBatch ? { aiBatch: latestAiBatch } : {}),
        })
      );
      logger.info(`Job ${payload.jobId} awaiting Azure OpenAI batch completion`, {
        pendingBatches: pending.length,
        batchIds: pending.map((entry) => entry.batchId),
        resumeAt: resumeMessage?.checkpoint ?? null,
      });

      // Stop periodic flushes before the final write, and wait for one in flight: a flush that
      // landed after it would put the earlier stage back, and the poller only reads awaiting_ai
      // jobs, so the job would stay `running` for good (#630).
      await logger.dispose({ flush: false });
      await logger.write((metrics) => updateIngestionJobMetrics(payload.jobId, metrics));
    };

    const persistPageRecords = async (
      connectorResult: Awaited<ReturnType<typeof connector.pullProducts>>,
      unit: {
        /** Checkpoint once these records are done; persisted if the worker pauses for AI. */
        checkpointAfter: IngestionCheckpoint;
        /** Continuation for the poller to enqueue after the batch; null if no work remains. */
        resumeMessage: IngestionJobQueueMessage | null;
        /** Names these records in the job log, e.g. "Records 11–20 of 250 on page 3". */
        chunkLabel: string;
      }
    ): Promise<boolean> => {
      connectorMetadata = { ...connectorMetadata, ...connectorResult.metadata };
      totalRecordsProcessed += connectorResult.records.length;

      // Upsert external products
      stage = "upsert_external_products";
      logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "running", stage, {
        queuedAt: payload.queuedAt,
        ...connectorMetadata,
      }));
      context.log(`Job ${payload.jobId} upserting ${connectorResult.records.length} external products`);

      const upsertStartedAt = Date.now();
      const persistenceMetrics = await upsertExternalProducts(source.dataSourceId, connectorResult.records);
      mergeMetrics(persistenceMetricsAggregate, persistenceMetrics as unknown as Record<string, unknown>);
      logger.info(`${unit.chunkLabel}: upserted ${connectorResult.records.length} external products`, {
        ...(persistenceMetrics as unknown as Record<string, unknown>),
        durationMs: Date.now() - upsertStartedAt,
      });

      let materializationMetrics: Record<string, unknown> | null = null;

      if (payload.request.source === "MakeupAPI" && payload.request.materializeToInventory) {
        stage = "materialize_inventory";
        logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "running", stage, {
          queuedAt: payload.queuedAt,
          ...connectorMetadata,
          ...persistenceMetricsAggregate,
        }));

        const materializeStartTime = Date.now();
        logger.info(`Materializing MakeupAPI records to inventory`, {
          recordCount: connectorResult.records.length,
          userId: payload.userId,
        });

        try {
          materializationMetrics = (await materializeMakeupApiRecords(
            connectorResult.records,
            source.dataSourceId
          )) as unknown as Record<string, unknown>;

          const materializeDuration = Date.now() - materializeStartTime;
          logger.info(`MakeupAPI materialization complete`, {
            ...materializationMetrics,
            durationMs: materializeDuration,
            recordsProcessed: connectorResult.records.length,
          });
        } catch (materializeError) {
          const materializeDuration = Date.now() - materializeStartTime;
          logger.error(`MakeupAPI materialization failed`, {
            error: getErrorMessage(materializeError),
            durationMs: materializeDuration,
            recordCount: connectorResult.records.length,
          });
          throw materializeError;
        }
      }

      if (materializesShadeProducts(payload.request.source) && payload.request.materializeToInventory) {
        stage = "materialize_inventory";
        logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "running", stage, {
          queuedAt: payload.queuedAt,
          ...connectorMetadata,
          ...persistenceMetricsAggregate,
        }));

        const materializeStartTime = Date.now();
        // The materializer logs the phases (image upload, hex detection + writes, batch
        // submission) and one summary line for the chunk to the job log.
        context.log(`Job ${payload.jobId} materializing ${payload.request.source} records to inventory`, {
          recordCount: connectorResult.records.length,
          userId: payload.userId,
          dataSourceId: source.dataSourceId,
          detectHexFromImage: imageWork.detectHexFromImage,
          overwriteDetectedHex,
          hexBatchEnabled: hexBatchConfig.enabled,
          hexBatchMinImages: hexBatchConfig.minImages,
        });

        try {
          materializationMetrics = (await materializeHoloTacoRecords(
            source.dataSourceId,
            connectorResult.records,
            {
              detectHexFromImage: imageWork.detectHexFromImage,
              detectHexOnSuspiciousOnly: payload.request.detectHexOnSuspiciousOnly,
              overwriteDetectedHex,
              storeImages: imageWork.storeImages,
              sourceKind: sourceSettings.kind,
              sourceName: payload.request.source,
              // Audit actor of brand-store corrections (moved / merged shades).
              actorUserId: payload.userId,
              jobId: payload.jobId,
              useBatchForHexDetection: hexBatchConfig.enabled && !hexBatchDegraded,
              batchMinImages: hexBatchConfig.minImages,
              onAiBatchSubmitted: async (batch) => {
                addAiBatch({ ...batch });
                // `write`, not `flush`: a flush does nothing while another one runs, which may have read the
                // metrics before this batch was in them. An error must not lose the batch; later writes carry it.
                await logger
                  .write((metrics) => updateIngestionJobMetrics(payload.jobId, metrics))
                  .catch((error) => context.warn(`Job ${payload.jobId} could not save batch ${batch.batchId} yet:`, error));
              },
              progressLogger: {
                info: (message, data) => logger.info(message, data),
                warn: (message, data) => logger.warn(message, data),
                error: (message, data) => logger.error(message, data),
              },
              chunkLabel: unit.chunkLabel,
            },
            `[${payload.request.source}]`
          )) as unknown as Record<string, unknown>;

          context.log(`Job ${payload.jobId} ${payload.request.source} materialization complete`, {
            durationMs: Date.now() - materializeStartTime,
            recordsProcessed: connectorResult.records.length,
          });

          // Batch submission failed and the materializer fell back to synchronous detection
          // (e.g. the batch deployment's enqueued-token limit). Use small synchronous chunks
          // for the rest of the job so the time budget keeps applying.
          if (!hexBatchDegraded && Number(materializationMetrics?.batchFallbacks) > 0) {
            hexBatchDegraded = true;
            logger.updateBaseMetrics({ [HEX_BATCH_DEGRADED_METRICS_KEY]: true });
            logger.warn(
              `Batch hex detection unavailable; continuing ${payload.request.source} with synchronous chunks of ${INGESTION_SYNC_CHUNK_SIZE}`
            );
          }
        } catch (materializeError) {
          const materializeDuration = Date.now() - materializeStartTime;
          logger.error(`${payload.request.source} materialization failed`, {
            error: getErrorMessage(materializeError),
            durationMs: materializeDuration,
            recordCount: connectorResult.records.length,
            detectHexFromImage: imageWork.detectHexFromImage,
            overwriteDetectedHex,
          });
          throw materializeError;
        }
      }

      if (payload.request.savedListings) {
        // After the materializer, which reads them as live listings: no buy link to a page nobody checked.
        const externalIds = connectorResult.records.map((record) => record.externalId);
        await transaction((client) => markListingsUnlisted(client, source.dataSourceId, externalIds));
      }

      materializationMetricsAggregate = mergeMetrics(
        materializationMetricsAggregate ?? {},
        materializationMetrics
      );

      const aiBatch =
        materializationMetrics &&
        typeof materializationMetrics === "object" &&
        materializationMetrics.aiBatch &&
        typeof materializationMetrics.aiBatch === "object"
          ? (materializationMetrics.aiBatch as Record<string, unknown>)
          : null;

      if (aiBatch && aiBatch.status === "submitted" && typeof aiBatch.batchId === "string") {
        addAiBatch({ ...aiBatch, batchId: aiBatch.batchId });
        // The materializer already logged the submission to the job log.
        context.log(`Job ${payload.jobId} submitted Azure OpenAI batch; continuing ingestion`, {
          batchId: aiBatch.batchId,
          requestCount: aiBatch.requestCount,
          pendingBatches: aiBatches.filter(isAiBatchPending).length,
        });

        // Pause only when the job would exceed its enqueued-token share; the poller resumes
        // it once the pending batches are applied. The last unit pauses at the end instead.
        if (unit.resumeMessage && aiBatches.filter(isAiBatchPending).length >= maxInFlightAiBatches) {
          checkpoint = unit.checkpointAfter;
          await pauseForAiBatches(unit.resumeMessage, aiBatch);
          return true;
        }
      }

      return false;
    };

    // Batch hex detection only submits a batch per call, so chunks can be larger; sync
    // detection costs an AI call + delay per record, so it runs in small chunks.
    const usesBatchHexDetection =
      hexBatchConfig.enabled &&
      materializesShadeProducts(payload.request.source) &&
      payload.request.materializeToInventory &&
      imageWork.detectHexFromImage;
    const currentChunkSize = (): number =>
      usesBatchHexDetection && !hexBatchDegraded ? INGESTION_BATCH_CHUNK_SIZE : INGESTION_SYNC_CHUNK_SIZE;
    let chunksThisInvocation = 0;
    let longestChunkMs = 0;

    // Always process at least one chunk per invocation so every continuation makes progress.
    const hasBudgetFor = (estimatedMs: number): boolean =>
      chunksThisInvocation === 0 ||
      Date.now() - invocationStartedAt + estimatedMs < timeBudgetMs;

    // Between chunks, stop if the job was cancelled/finished elsewhere or a newer
    // continuation has taken over. Never write to the job row after this returns false.
    const stillOwnsJob = async (): Promise<boolean> => {
      const currentJob = await getIngestionJobById(payload.jobId);
      if (!currentJob || currentJob.status !== "running") {
        context.log(
          `Job ${payload.jobId} is ${currentJob?.status ?? "missing"}; stopping worker without updating it`
        );
        return false;
      }
      const dbCheckpoint = readCheckpointFromMetrics(currentJob.metrics);
      if (dbCheckpoint && dbCheckpoint.continuationCount > checkpoint.continuationCount) {
        context.warn(
          `Job ${payload.jobId} superseded by continuation ${dbCheckpoint.continuationCount}; stopping worker`
        );
        return false;
      }
      // A duplicate delivery of the same generation got further than this worker; stop rather
      // than write an older checkpoint over its progress.
      if (
        dbCheckpoint &&
        dbCheckpoint.continuationCount === checkpoint.continuationCount &&
        isCheckpointAhead(dbCheckpoint, checkpoint)
      ) {
        context.warn(
          `Job ${payload.jobId} checkpoint advanced by another worker (page ${dbCheckpoint.nextPage}, record ${dbCheckpoint.recordOffset}); stopping worker`
        );
        return false;
      }
      return true;
    };

    // Persist the checkpoint so a hard kill loses at most one chunk of work.
    const saveProgress = async (): Promise<void> => {
      logger.updateBaseMetrics(withPipelineMetrics(buildCumulativeMetrics(), "running", stage, {
        queuedAt: payload.queuedAt,
        [CHECKPOINT_METRICS_KEY]: checkpoint,
        [WORKER_TOTALS_METRICS_KEY]: buildWorkerTotals(),
      }));
      try {
        await logger.write((metrics) => updateIngestionJobMetrics(payload.jobId, metrics));
      } catch (error) {
        // Not fatal: a restart would redo work since the last saved checkpoint.
        logger.warn(`Failed to save ingestion checkpoint`, { error: getErrorMessage(error) });
      }
    };

    // Time budget spent with work remaining: persist the checkpoint, then enqueue a
    // continuation. The job stays `running` and the next invocation picks it up.
    const handOffToContinuation = async (): Promise<void> => {
      const continuationCheckpoint: IngestionCheckpoint = {
        ...checkpoint,
        continuationCount: checkpoint.continuationCount + 1,
        updatedAt: new Date().toISOString(),
      };
      stage = CONTINUATION_QUEUED_STAGE;
      logger.updateBaseMetrics(withPipelineMetrics(buildCumulativeMetrics(), "running", stage, {
        queuedAt: payload.queuedAt,
        workerPausedAt: new Date().toISOString(),
        [CHECKPOINT_METRICS_KEY]: continuationCheckpoint,
        [WORKER_TOTALS_METRICS_KEY]: buildWorkerTotals(),
      }));
      logger.info(
        `Job ${payload.jobId} used ${Date.now() - invocationStartedAt}ms of its ${timeBudgetMs}ms budget; continuing in a new invocation`,
        { ...continuationCheckpoint }
      );

      // Stop periodic flushes first: once the continuation is enqueued the next invocation
      // owns the row, and a late flush from here would overwrite its progress.
      await logger.dispose({ flush: false });
      await logger.write((metrics) => updateIngestionJobMetrics(payload.jobId, metrics));

      stage = CONTINUATION_ENQUEUE_STAGE;
      await enqueueIngestionContinuation({ ...payload, checkpoint: continuationCheckpoint });
      context.log(
        `Job ${payload.jobId} continuation ${continuationCheckpoint.continuationCount} enqueued`,
        { nextPage: continuationCheckpoint.nextPage, recordOffset: continuationCheckpoint.recordOffset }
      );
    };

    const exhaustive = payload.request.exhaustive;
    // Pages pulled across all invocations. A partially processed page is not in
    // pagesCompleted, so re-pulling it on resume counts it exactly once.
    let pagesFetched = exhaustive ? checkpoint.pagesCompleted : 0;
    let capped = false;

    if (exhaustive) {
      logger.info(`Exhaustive mode: paging through all records from ${payload.request.source}`, {
        startPage: checkpoint.nextPage,
        startOffset: checkpoint.recordOffset,
        pageSize: payload.request.pageSize,
      });
    }

    // Non-exhaustive runs are a single page (up to maxRecords) but checkpoint the same way.
    while (true) {
      if (exhaustive && pagesFetched >= EXHAUSTIVE_PAGE_LIMIT) {
        capped = true;
        connectorMetadata = {
          ...connectorMetadata,
          pagesFetched,
          exhaustive: false,
          requestedExhaustive: true,
          capped: true,
          pageLimit: EXHAUSTIVE_PAGE_LIMIT,
        };
        logger.warn(`Exhaustive mode reached page safety cap for ${payload.request.source}`, {
          source: payload.request.source,
          pagesFetched,
          currentPage: checkpoint.nextPage - 1,
          pageLimit: EXHAUSTIVE_PAGE_LIMIT,
          totalRecordsProcessed,
        });
        break;
      }

      if (!hasBudgetFor(longestChunkMs)) {
        await handOffToContinuation();
        return;
      }

      const pageNumber = checkpoint.nextPage;
      let pageResult: Awaited<ReturnType<ProductConnector["pullProducts"]>>;
      try {
        pageResult = await connector.pullProducts({
          searchTerm: payload.request.searchTerm,
          page: pageNumber,
          pageSize: payload.request.pageSize,
          maxRecords: exhaustive ? payload.request.pageSize : payload.request.maxRecords,
          recentDays: payload.request.recentDays,
          catalogCache,
          // A crawling connector (sitemap) stops its request loop in time to save and hand off.
          deadlineMs: invocationStartedAt + timeBudgetMs,
          // Events the connector logs as they happen (a crawl giving up on a page).
          log: (level, message, data) => (level === "warn" ? logger.warn(message, data) : logger.info(message, data)),
          // An overwrite run asks the AI about every name again; any other reuses its stored answers.
          ...(payload.request.overwriteDetectedHex
            ? {}
            : { loadStoredNameColors: (externalIds) => loadStoredNameColors(source.dataSourceId, externalIds) }),
        });
      } catch (pullError) {
        // A newer invocation saved the crawl checkpoint first: it owns the job. Stop like a
        // lost-ownership stop, without processing, writing the job row or queueing anything.
        if (pullError instanceof ConnectorCheckpointSupersededError) {
          context.warn(`Job ${payload.jobId} ${pullError.message}; stopping worker without updating it`);
          await logger.dispose({ flush: false });
          return;
        }
        // The store closed after earlier chunks submitted AI batches that are still pending.
        // Ending the job now would strand them (the poller only reads awaiting_ai jobs), so
        // record the closure and hand the job to the poller with nothing left to resume: it
        // applies the batches, then completes the job at stage store_closed.
        if (isStoreClosedError(pullError) && aiBatches.some(isAiBatchPending)) {
          const storeClosed = buildStoreClosedMetrics(pullError, stage);
          logStoreClosed(logger, payload.jobId, pullError, stage);
          logger.updateBaseMetrics({ storeClosed });
          trackIngestionStoreClosed(payload.jobId, storeClosedEventDetails(pullError));
          await pauseForAiBatches(null);
          return;
        }
        throw pullError;
      }
      const records = pageResult.records;

      // Every pull, partial crawls included: stop before persisting anything (listing freshness,
      // records, progress) or pulling again when the job was cancelled or taken over.
      if (!(await stillOwnsJob())) {
        await logger.dispose({ flush: false });
        return;
      }

      // Pages a crawling connector gave up on in this pull: already logged through `log` when
      // recorded; the list stays out of the job metrics (the running `failedPages` count stays).
      if (pageResult.metadata && "failedThisPull" in pageResult.metadata) {
        const { failedThisPull: _failedThisPull, ...metadataWithoutFailures } = pageResult.metadata;
        pageResult = { ...pageResult, metadata: metadataWithoutFailures };
      }

      // A crawling connector still reading its catalog: no records yet, and an empty partial
      // result never ends the job. Call again with the same page number; each partial pull
      // counts against the time budget, and the job hands off when another pull would not fit.
      if (pageResult.metadata?.catalogComplete === false) {
        connectorMetadata = { ...connectorMetadata, ...pageResult.metadata };
        logger.info(
          `Crawled ${String(pageResult.metadata.crawledPages ?? "?")} of ${String(pageResult.metadata.totalPages ?? "?")} pages (checkpoint ${String(pageResult.metadata.checkpointGeneration ?? "?")})`,
          { page: pageNumber, ...pageResult.metadata }
        );
        await saveProgress();
        const nextPullEstimateMs = asFinitePositiveNumber(pageResult.metadata.crawlPullEstimateMs) ?? 0;
        if (Date.now() - invocationStartedAt + nextPullEstimateMs >= timeBudgetMs) {
          await handOffToContinuation();
          return;
        }
        continue;
      }

      if (!listingFreshnessDone && pageResult.catalog) {
        listingFreshnessDone = true;
        try {
          const freshness = await transaction((client) =>
            markExternalProductsMissing(client, source.dataSourceId, pageResult.catalog!, { jobId: payload.jobId })
          );
          persistenceMetricsAggregate.listingsMarkedMissing = freshness.marked;
          persistenceMetricsAggregate.listingsCleared = freshness.cleared;
          if (freshness.refused) {
            persistenceMetricsAggregate.listingsRefused = freshness.refused.wouldMark;
            logger.warn(
              `Listing freshness refused: ${freshness.refused.wouldMark} of ${freshness.refused.live} live listings are not in this catalog. If the store really dropped them, run it again: the next run accepts it`,
              { ...freshness }
            );
          }
          logger.info(
            freshness.skipped
              ? "Listing freshness skipped: the catalog fetch was incomplete, empty or far smaller than before"
              : `Listing freshness: ${freshness.marked} marked missing, ${freshness.cleared} cleared`,
            { ...freshness }
          );
        } catch (freshnessError) {
          logger.warn("Listing freshness update failed; continuing ingestion", {
            error: getErrorMessage(freshnessError),
          });
        }
      }

      // Stop decisions always use the FULL page, never a chunk of it.
      let stopReason: string | null = null;
      if (exhaustive) {
        logger.info(`Exhaustive page ${pageNumber}: ${records.length} records`, {
          page: pageNumber,
          ...pageResult.metadata,
        });

        stopReason = getExhaustiveStopReason(pageResult, pageNumber);
        if (records.length === 0) {
          connectorMetadata = {
            ...connectorMetadata,
            ...pageResult.metadata,
            pagesFetched,
            exhaustive: true,
            requestedExhaustive: true,
            capped: false,
            pageLimit: EXHAUSTIVE_PAGE_LIMIT,
          };
          logger.info(`Exhaustive mode stopping after page ${pageNumber}: ${stopReason ?? "empty page"}`, {
            page: pageNumber,
            pagesFetched,
            source: payload.request.source,
            recordCount: records.length,
          });
          break;
        }

        pagesFetched++;
        connectorMetadata = {
          ...connectorMetadata,
          ...pageResult.metadata,
          pagesFetched,
          exhaustive: true,
          requestedExhaustive: true,
          capped: false,
          pageLimit: EXHAUSTIVE_PAGE_LIMIT,
        };
      } else {
        connectorMetadata = { ...connectorMetadata, ...pageResult.metadata };
        logger.info(`Pulled page ${pageNumber}: ${records.length} records`, {
          page: pageNumber,
          ...pageResult.metadata,
        });
      }

      const hasNextPage = exhaustive && !stopReason && pagesFetched < EXHAUSTIVE_PAGE_LIMIT;
      const pagesCompletedBeforePage = checkpoint.pagesCompleted;
      const positionAfter = (recordEnd: number) =>
        recordEnd < records.length
          ? { nextPage: pageNumber, recordOffset: recordEnd, pagesCompleted: pagesCompletedBeforePage }
          : { nextPage: pageNumber + 1, recordOffset: 0, pagesCompleted: pagesCompletedBeforePage + 1 };

      let offset = Math.min(checkpoint.recordOffset, records.length);
      if (offset > 0) {
        logger.info(`Resuming page ${pageNumber} at record ${offset} of ${records.length}`);
      }
      if (offset >= records.length) {
        // The page shrank since the checkpoint was written; nothing left on it.
        checkpoint = { ...checkpoint, ...positionAfter(records.length), updatedAt: new Date().toISOString() };
      }

      while (offset < records.length) {
        if (!hasBudgetFor(longestChunkMs)) {
          await handOffToContinuation();
          return;
        }

        const chunk = records.slice(offset, offset + currentChunkSize());
        const chunkEnd = offset + chunk.length;
        const checkpointAfter: IngestionCheckpoint = {
          ...checkpoint,
          ...positionAfter(chunkEnd),
          recordsProcessed: totalRecordsProcessed + chunk.length,
          updatedAt: new Date().toISOString(),
        };
        const workRemainsAfterChunk = chunkEnd < records.length || hasNextPage;
        const resumeMessage: IngestionJobQueueMessage | null = workRemainsAfterChunk
          ? {
              ...payload,
              checkpoint: { ...checkpointAfter, continuationCount: checkpointAfter.continuationCount + 1 },
            }
          : null;

        const chunkLabel = `Records ${offset + 1}–${chunkEnd} of ${records.length} on page ${pageNumber}`;
        context.log(`Job ${payload.jobId} processing ${chunkLabel}`);

        const chunkStartedAt = Date.now();
        const shouldPauseForAiBatch = await persistPageRecords(
          { ...pageResult, records: chunk },
          { checkpointAfter, resumeMessage, chunkLabel }
        );
        if (shouldPauseForAiBatch) {
          return;
        }

        longestChunkMs = Math.max(longestChunkMs, Date.now() - chunkStartedAt);
        chunksThisInvocation++;
        offset = chunkEnd;
        checkpoint = checkpointAfter;

        if (!(await stillOwnsJob())) {
          await logger.dispose({ flush: false });
          return;
        }
        await saveProgress();
      }

      if (!exhaustive) {
        break;
      }

      if (stopReason) {
        logger.info(`Exhaustive mode stopping after page ${pageNumber}: ${stopReason}`, {
          page: pageNumber,
          pagesFetched,
          source: payload.request.source,
          recordCount: records.length,
        });
        break;
      }
    }

    if (exhaustive) {
      logger.info(`Exhaustive pull complete: ${totalRecordsProcessed} total records across ${pagesFetched} pages`, {
        capped,
      });
    }

    if (aiBatches.some(isAiBatchPending)) {
      // Every record is committed; only detected hex is still outstanding.
      await pauseForAiBatches(null);
      return;
    }

    // Build final metrics with logs
    logger.updateBaseMetrics(withPipelineMetrics(buildCumulativeMetrics(), "succeeded", "completed", {
      queuedAt: payload.queuedAt,
      workerCompletedAt: new Date().toISOString(),
      [CHECKPOINT_METRICS_KEY]: checkpoint,
      [WORKER_TOTALS_METRICS_KEY]: buildWorkerTotals(),
    }));
    logger.info(`Job ${payload.jobId} completed successfully`);

    await logger.write((metrics) => markIngestionJobSucceeded(payload.jobId, metrics));
    await logger.dispose();
  } catch (error: unknown) {
    if (isStoreClosedError(error)) {
      // A locked store (password page, maintenance) is not a failure (#529): end the job
      // `succeeded` at stage `store_closed`, leave the catalog as it is (nothing is pruned or
      // marked missing, since the pull never returned), and let the next run try again.
      await finishStoreClosedJob(payload, requestedMetrics, stage, logger, error);
      return;
    }
    const message = getErrorMessage(error);
    // The stack goes to the server log only: the job log is stored and sent to the admin page.
    logger.error(`Job ${payload.jobId} failed: ${message}`);
    if (error instanceof Error && error.stack) context.error(error.stack);

    if (!ownsJobRow) {
      // The job was never claimed (the row could not be read or marked running), so its state is
      // unknown: leave it alone and let the queue redeliver. After the last delivery the poison
      // handler decides from the row.
      await logger.dispose({ flush: false });
      throw error;
    }

    let failureRecorded = true;
    try {
      logger.updateBaseMetrics(withPipelineMetrics(requestedMetrics, "failed", stage, {
        queuedAt: payload.queuedAt,
        failedAt: new Date().toISOString(),
        failedStage: stage,
      }));
      await logger.write((metrics) => markIngestionJobFailed(payload.jobId, message, metrics));
    } catch (markFailedError) {
      failureRecorded = false;
      logger.error("Failed to update job failure status", {
        originalError: message,
        markError: getErrorMessage(markFailedError),
      });
    }
    await logger.dispose();
    if (!failureRecorded) {
      // Completing the message here would leave the job `running` with nothing left to finish it
      // (#548, #630). Throw so the queue redelivers it: the run resumes from its checkpoint.
      throw error;
    }
  }
}

async function handleListIngestionJobs(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/jobs");

  try {
    const url = new URL(request.url);
    const limit = clampInt(url.searchParams.get("limit"), 20, 1, 100);
    const source = url.searchParams.get("source")?.trim() || undefined;

    const result = await listIngestionJobs(limit, source);
    return {
      status: 200,
      jsonBody: result satisfies IngestionJobListResponse,
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to list ingestion jobs", "ingestion.list-ingestion-jobs");
  }
}

async function handleGetIngestionJob(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/jobs/{id}");

  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "job id is required" } };
  }

  const parsedId = parseIdText(id);
  if (parsedId === null) {
    return { status: 400, jsonBody: { error: "job id must be a positive integer" } };
  }

  try {
    const job = await getIngestionJobById(parsedId);
    if (!job) {
      return { status: 404, jsonBody: { error: "Ingestion job not found" } };
    }

    return {
      status: 200,
      jsonBody: { job } satisfies IngestionJobRunResponse,
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to fetch ingestion job", "ingestion.fetch-ingestion-job");
  }
}

async function ingestionJobsHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "GET") {
    return handleListIngestionJobs(request, context);
  }
  if (method === "POST") {
    return enqueueIngestionJob(request, context, userId);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function ingestionJobDetailHandler(
  request: HttpRequest,
  context: InvocationContext,
  _userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "GET") {
    return handleGetIngestionJob(request, context);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function handleCancelIngestionJob(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "job id is required" } };
  }

  const parsedId = parseIdText(id);
  if (parsedId === null) {
    return { status: 400, jsonBody: { error: "job id must be a positive integer" } };
  }

  let body: Partial<{ reason: string }>;
  try {
    body = ((await request.json()) ?? {}) as typeof body;
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }

  const reason = (typeof body.reason === "string" && body.reason.trim()) || "Cancelled by admin";

  try {
    context.log(`DELETE /api/ingestion/jobs/${parsedId} - reason: ${reason}`);

    const job = await getIngestionJobById(parsedId);
    if (!job) {
      return { status: 404, jsonBody: { error: "Ingestion job not found" } };
    }

    if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
      return {
        status: 400,
        jsonBody: { error: `Cannot cancel job in status: ${job.status}` },
      };
    }

    if (!(await cancelIngestionJob(parsedId, reason.slice(0, MAX_CANCEL_REASON_LENGTH)))) {
      return { status: 409, jsonBody: { error: "The job finished before it could be cancelled" } };
    }
    trackEvent("ingestion.job_cancelled", { jobId: parsedId, adminUserId });

    const updatedJob = await getIngestionJobById(parsedId);
    return {
      status: 200,
      jsonBody: { job: updatedJob },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to cancel ingestion job", "ingestion.cancel-ingestion-job");
  }
}

async function ingestionJobCancelHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "DELETE") {
    return handleCancelIngestionJob(request, context, userId);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function handleListDataSources(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/sources");

  try {
    await ensureSupportedShopifyDataSources();
    const sources = await listDataSources(true);
    return {
      status: 200,
      jsonBody: {
        sources: sources.map((source) => ({
          ...source,
          protocol: isSupportedSource(source.name) ? SOURCE_PROTOCOL_MAP[source.name] : "Custom",
          queueable: isRunnableConnectorSource(source.name),
        })),
      },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to list data sources", "ingestion.list-data-sources");
  }
}

async function dataSourcesHandler(
  request: HttpRequest,
  context: InvocationContext,
  _userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "GET") {
    return handleListDataSources(request, context);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function handleGetSourcesWithSettings(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/sources?withSettings=true");

  try {
    const sources = await listDataSourcesWithSettings(true);
    return {
      status: 200,
      jsonBody: { sources },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to list data sources", "ingestion.list-data-sources");
  }
}

/**
 * The switches in a settings PATCH body, or null unless it is an object holding at least one of
 * `keys`, only those keys, and only true/false values.
 */
function parseSwitches<K extends string>(body: unknown, keys: readonly K[]): Partial<Record<K, boolean>> | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const entries = Object.entries(body);
  const valid =
    entries.length > 0 &&
    entries.every(([key, value]) => (keys as readonly string[]).includes(key) && typeof value === "boolean");
  return valid ? (body as Partial<Record<K, boolean>>) : null;
}

const SOURCE_SETTING_KEYS = ["downloadImages", "detectHex", "overwriteExisting"] as const;
const GLOBAL_SETTING_KEYS = ["downloadImages", "detectHex"] as const;

const switchesError = (keys: readonly string[]) => ({
  status: 400,
  jsonBody: { error: `Request body must set ${keys.join(", ")} to true or false` },
});

async function handleUpdateSourceSettings(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "source id is required" } };
  }

  const parsedId = parseIdText(id);
  if (parsedId === null) {
    return { status: 400, jsonBody: { error: "source id must be a positive integer" } };
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const body = parseSwitches(raw, SOURCE_SETTING_KEYS);
  if (!body) return switchesError(SOURCE_SETTING_KEYS);

  context.log(`PATCH /api/ingestion/sources/${parsedId}/settings`, body);

  try {
    if (!(await updateDataSourceSettings(parsedId, body))) {
      return { status: 404, jsonBody: { error: "Data source not found" } };
    }
    trackEvent("ingestion.source_settings_updated", { adminUserId, dataSourceId: parsedId, ...body });
    return {
      status: 200,
      jsonBody: { success: true },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to update data source settings", "ingestion.update-data-source-settings");
  }
}

async function handleGetGlobalSettings(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/settings");

  try {
    const settings = await getGlobalSettings();
    return {
      status: 200,
      jsonBody: { settings },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to get global settings", "ingestion.get-global-settings");
  }
}

async function handleUpdateGlobalSettings(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const body = parseSwitches(raw, GLOBAL_SETTING_KEYS);
  if (!body) return switchesError(GLOBAL_SETTING_KEYS);

  context.log(`PATCH /api/ingestion/settings`, body);

  try {
    await updateGlobalSettings(body);
    trackEvent("ingestion.settings_updated", { adminUserId, ...body });
    const settings = await getGlobalSettings();
    return {
      status: 200,
      jsonBody: { settings },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to update global settings", "ingestion.update-global-settings");
  }
}

async function sourceSettingsHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "PATCH") {
    return handleUpdateSourceSettings(request, context, userId);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function globalSettingsHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "GET") {
    return handleGetGlobalSettings(request, context);
  }
  if (method === "PATCH") {
    return handleUpdateGlobalSettings(request, context, userId);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function handleGetQueueStats(
  _request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  context.log("GET /api/ingestion/queue/stats");

  try {
    const stats = await getQueueStats(INGESTION_JOB_QUEUE_NAME);
    return {
      status: 200,
      jsonBody: stats,
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to get queue stats", "ingestion.get-queue-stats");
  }
}

async function handlePurgeQueue(
  _request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  context.log(`DELETE /api/ingestion/queue/messages by admin user ${adminUserId}`);

  try {
    const result = await purgeQueue(INGESTION_JOB_QUEUE_NAME);
    if (!result.success) {
      context.error("Error purging queue:", result.error);
      return {
        status: 500,
        jsonBody: { error: "Failed to purge queue", requestId: context.invocationId },
      };
    }
    // Their messages are gone, so nothing would ever move these jobs on (#668).
    const cancelled = await cancelIngestionJobsWaitingForMessage("Cancelled: the ingestion queue was purged");
    trackEvent("ingestion.queue_purged", {
      adminUserId,
      cancelledJobs: cancelled.length,
      jobIds: cancelled.join(",").slice(0, 500),
    });
    return {
      status: 200,
      jsonBody: { ...result, cancelledJobs: cancelled.length },
    };
  } catch (error) {
    return internalServerError(context, error, "Failed to purge queue", "ingestion.purge-queue");
  }
}

async function queueStatsHandler(
  request: HttpRequest,
  context: InvocationContext,
  _userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "GET") {
    return handleGetQueueStats(request, context);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function queueMessagesHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const method = request.method?.toUpperCase();
  if (method === "DELETE") {
    return handlePurgeQueue(request, context, userId);
  }
  return { status: 405, jsonBody: { error: "Method not allowed" } };
}

async function bulkIngestionHandler(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log(`POST /api/ingestion/bulk by admin user ${userId}`);

  let body: Partial<BulkIngestionRequest>;
  try {
    body = ((await request.json()) ?? {}) as Partial<BulkIngestionRequest>;
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }

  if (!Array.isArray(body.sources) || body.sources.length === 0) {
    return { status: 400, jsonBody: { error: "sources must be a non-empty array" } };
  }

  if (body.sources.length > MAX_BULK_SOURCES) {
    return {
      status: 400,
      jsonBody: { error: `sources must not contain more than ${MAX_BULK_SOURCES} entries` },
    };
  }

  const dedupedSources = [...new Set(body.sources)];
  const invalidSources = dedupedSources.filter((s) => !isSupportedSource(s));
  if (invalidSources.length > 0) {
    return {
      status: 400,
      jsonBody: { error: `Unsupported sources: ${invalidSources.join(", ")}` },
    };
  }

  const sources = dedupedSources as SupportedConnectorSource[];
  const nonRunnableSources = sources.filter((source) => !hasRunnableConnector(source));
  if (nonRunnableSources.length > 0) {
    return {
      status: 400,
      jsonBody: { error: `No ingestion connector available for: ${nonRunnableSources.join(", ")}` },
    };
  }
  // Provision first (a pending Shopify source is created disabled), then check, so nothing is queued.
  const ensuredRows = new Map<string, DataSourceRecord | null>();
  try {
    for (const source of sources) {
      ensuredRows.set(source, await ensureDataSourceByName(source));
    }
  } catch (error) {
    return internalServerError(context, error, "Bulk ingestion: provisioning data sources failed", "ingestion.bulk");
  }
  const blockedSources = partitionBlockedSources([...ensuredRows.values()]);
  if (blockedSources.length > 0) {
    return {
      status: 409,
      jsonBody: {
        error: "source_blocked",
        message: `Known-blocked sources (metadata.blocked): ${blockedSources.join(", ")}`,
        sources: blockedSources,
      },
    };
  }
  const disabledSources = partitionDisabledSources([...ensuredRows.values()]);
  if (disabledSources.length > 0) {
    return {
      status: 409,
      jsonBody: {
        error: "source_disabled",
        message: `Disabled sources (pending approval or switched off): ${disabledSources.join(", ")}`,
        sources: disabledSources,
      },
    };
  }
  // Same-source guard (#532): each source is admitted atomically (`admitIngestionJob`: advisory
  // lock, active-job check and insert in one transaction); a busy source is skipped, not queued twice.
  const skipped: NonNullable<BulkIngestionResponse["skipped"]> = [];
  const options = body.options ?? {};
  const queuedAt = new Date().toISOString();
  const queueMessages: Array<{
    message: IngestionJobQueueMessage;
    source: SupportedConnectorSource;
    requestedMetrics: Record<string, unknown>;
  }> = [];
  const jobs: IngestionJobRecord[] = [];
  const createdJobs: Array<{
    jobId: number;
    requestedMetrics: Record<string, unknown>;
    source: SupportedConnectorSource;
  }> = [];

  try {
    for (const source of sources) {
      const normalizedRequest: NormalizedIngestionJobRequest = buildBulkRunRequest(source, options);

      const requestedMetrics = buildRequestedMetrics(normalizedRequest, userId);

      const dataSource = ensuredRows.get(source) ?? null;
      if (!dataSource) {
        context.warn(`Bulk: data source '${source}' not found, skipping`);
        continue;
      }

      const queuedMetrics = withPipelineMetrics(requestedMetrics, "queued", "queued", {
        queuedAt,
        queueName: INGESTION_JOB_QUEUE_NAME,
        bulkRun: true,
      });

      const admission = await admitIngestionJob(
        Number(dataSource.dataSourceId),
        JOB_TYPE_CONNECTOR_VERIFY,
        queuedMetrics
      );
      if (!admission.admitted) {
        skipped.push({ source, reason: "already_running", jobId: String(admission.activeJobId) });
        continue;
      }
      const job = admission.job;
      createdJobs.push({ jobId: job.jobId, requestedMetrics, source });

      const queueMessage: IngestionJobQueueMessage = {
        jobId: job.jobId,
        userId,
        queuedAt,
        request: normalizedRequest,
        requestedMetrics,
      };
      queueMessages.push({ message: queueMessage, source, requestedMetrics });

      const loadedJob = await getIngestionJobById(job.jobId);
      if (loadedJob) {
        jobs.push(loadedJob);
      }
    }

    if (queueMessages.length === 0) {
      if (skipped.length > 0) {
        return {
          status: 409,
          jsonBody: {
            error: "source_busy",
            message: `Every source already has a job queued or running: ${skipped.map((s) => s.source).join(", ")}`,
            skipped,
          },
        };
      }
      return { status: 400, jsonBody: { error: "No valid sources could be queued" } };
    }

    // One send per job, so a failure fails only the job it belongs to and no job is left queued
    // without a message (#668).
    const failed: string[] = [];
    for (const { message, source, requestedMetrics } of queueMessages) {
      try {
        await sendIngestionQueueMessage(message);
      } catch (error) {
        failed.push(source);
        context.error(`Bulk: could not queue ${source}`, error);
        await markIngestionJobFailed(
          message.jobId,
          getErrorMessage(error),
          withPipelineMetrics(requestedMetrics, "failed", "queue_enqueue", {
            queuedAt,
            queueName: INGESTION_JOB_QUEUE_NAME,
            bulkRun: true,
            source,
            failedAt: new Date().toISOString(),
            failedStage: "queue_enqueue",
          })
        );
        const index = jobs.findIndex((job) => Number(job.jobId) === message.jobId);
        const failedJob = await getIngestionJobById(message.jobId);
        if (index >= 0 && failedJob) jobs[index] = failedJob;
      }
    }
    if (failed.length === queueMessages.length) {
      return {
        status: 500,
        jsonBody: { error: "Failed to enqueue ingestion jobs", jobs, requestId: context.invocationId },
      };
    }

    return {
      status: 202,
      jsonBody: {
        enqueued: queueMessages.length - failed.length,
        jobs,
        ...(failed.length > 0 ? { failed } : {}),
        ...(skipped.length > 0 ? { skipped } : {}),
      } satisfies BulkIngestionResponse,
    };
  } catch (error: unknown) {
    const message = getErrorMessage(error);
    context.error("Bulk ingestion enqueue failed:", error);

    for (const createdJob of createdJobs) {
      try {
        await markIngestionJobFailed(
          createdJob.jobId,
          message,
          withPipelineMetrics(createdJob.requestedMetrics, "failed", "queue_enqueue", {
            queuedAt,
            queueName: INGESTION_JOB_QUEUE_NAME,
            bulkRun: true,
            source: createdJob.source,
            failedAt: new Date().toISOString(),
            failedStage: "queue_enqueue",
          })
        );
      } catch (markFailedError) {
        context.error(`Failed to mark bulk ingestion job ${createdJob.jobId} as failed:`, markFailedError);
      }
    }

    return internalServerError(context, error, "Failed to enqueue bulk ingestion", "ingestion.bulk-enqueue");
  }
}

app.http("ingestion-jobs", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/jobs",
  handler: withCors(withAdmin(ingestionJobsHandler)),
});

app.http("ingestion-job-detail", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/jobs/{id}",
  handler: withCors(withAdmin(ingestionJobDetailHandler)),
});

app.http("ingestion-job-cancel", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/jobs/{id}/cancel",
  handler: withCors(withAdmin(ingestionJobCancelHandler)),
});

app.http("ingestion-bulk", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/bulk",
  handler: withCors(withAdmin(bulkIngestionHandler)),
});

app.http("ingestion-sources", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/sources",
  handler: withCors(withAdmin(dataSourcesHandler)),
});

app.http("ingestion-source-settings", {
  methods: ["PATCH", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/sources/{id}/settings",
  handler: withCors(withAdmin(sourceSettingsHandler)),
});

app.http("ingestion-settings", {
  methods: ["GET", "PATCH", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/settings",
  handler: withCors(withAdmin(globalSettingsHandler)),
});

app.http("ingestion-queue-stats", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/queue/stats",
  handler: withCors(withAdmin(queueStatsHandler)),
});

app.http("ingestion-queue-messages", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/queue/messages",
  handler: withCors(withAdmin(queueMessagesHandler)),
});
