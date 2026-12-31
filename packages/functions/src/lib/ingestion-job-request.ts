import type { IngestionJobRequest } from "./ingestion-continuation";
import { parseCatalogSnapshot } from "./ingestion-catalog-cache";
import type { SupportedConnectorSource } from "./connectors/types";

/**
 * Job request defaults and metrics shared by the ingestion endpoints and the nightly catalog
 * refresh timer (#532), so a scheduled refresh queues exactly what an admin bulk run queues.
 */

export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const DEFAULT_MAX_RECORDS = 20;
export const MAX_PAGE_SIZE = 100;
export const DEFAULT_SEARCH_TERM = "nail polish";
/** `ingestion_job.job_type` of every connector run. */
export const JOB_TYPE_CONNECTOR_VERIFY = "connector_verify";
/**
 * Key in `ingestion_job.metrics_json` where the worker stores the job's whole request, so the
 * stranded-job sweep (`lib/ingestion-stranded.ts`, #630) can rebuild its queue message.
 */
export const JOB_REQUEST_METRICS_KEY = "jobRequest";

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

/** A positive integer from a number or a digits-only string, else null. */
export function parsePositiveInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isSafeInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

function parseBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "string") {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === "true") {
      return true;
    }
    if (trimmed === "false") {
      return false;
    }
  }

  return null;
}

/** Validate an untrusted job request (queue payload, or the copy stored on the job row); null when malformed. */
export function parseNormalizedRequest(value: unknown): IngestionJobRequest | null {
  if (!isRecord(value)) {
    return null;
  }

  const source =
    typeof value.source === "string" && value.source.trim().length > 0
      ? value.source.trim()
      : null;
  const searchTerm =
    typeof value.searchTerm === "string" && value.searchTerm.trim().length > 0
      ? value.searchTerm.trim()
      : null;
  const page = parsePositiveInt(value.page);
  const pageSize = parsePositiveInt(value.pageSize);
  const maxRecords = parsePositiveInt(value.maxRecords);

  const materializeToInventory =
    value.materializeToInventory === undefined
      ? true
      : parseBoolean(value.materializeToInventory);
  const detectHexFromImage =
    value.detectHexFromImage === undefined
      ? true
      : parseBoolean(value.detectHexFromImage);
  const detectHexOnSuspiciousOnly =
    value.detectHexOnSuspiciousOnly === undefined
      ? false
      : parseBoolean(value.detectHexOnSuspiciousOnly);
  const overwriteDetectedHex =
    value.overwriteDetectedHex === undefined
      ? false
      : parseBoolean(value.overwriteDetectedHex);
  const collectTrainingData =
    value.collectTrainingData === undefined
      ? false
      : parseBoolean(value.collectTrainingData);
  const exhaustive =
    value.exhaustive === undefined
      ? false
      : parseBoolean(value.exhaustive);

  let recentDays: number | undefined;
  if (value.recentDays === undefined || value.recentDays === null) {
    recentDays = undefined;
  } else {
    const parsedRecentDays = parsePositiveInt(value.recentDays);
    if (parsedRecentDays === null) {
      return null;
    }
    recentDays = parsedRecentDays;
  }

  // A malformed pointer must not turn into a run that reads the store.
  const savedListings = value.savedListings === undefined ? undefined : parseCatalogSnapshot(value.savedListings);

  if (
    savedListings === null ||
    source === null ||
    searchTerm === null ||
    page === null ||
    pageSize === null ||
    maxRecords === null ||
    materializeToInventory === null ||
    detectHexFromImage === null ||
    detectHexOnSuspiciousOnly === null ||
    overwriteDetectedHex === null ||
    collectTrainingData === null ||
    exhaustive === null
  ) {
    return null;
  }

  return {
    source: source as SupportedConnectorSource,
    searchTerm,
    page,
    pageSize,
    maxRecords,
    materializeToInventory,
    detectHexFromImage,
    detectHexOnSuspiciousOnly,
    overwriteDetectedHex,
    collectTrainingData,
    exhaustive,
    recentDays,
    ...(savedListings ? { savedListings } : {}),
  };
}

export interface BulkRunOptions {
  materializeToInventory?: boolean;
  detectHexFromImage?: boolean;
  overwriteDetectedHex?: boolean;
}

/**
 * The request of one source in a bulk run (`POST /api/ingestion/bulk`): the whole catalog
 * (`exhaustive`, 100 per page), materialized into catalog shades and hex-detected unless the
 * options say otherwise (the source's own `detectHex` / image settings still apply in the
 * worker), never overwriting detected hexes. `materializeToInventory` is the historical name of
 * the catalog materialization switch: ingestion writes catalog rows only, never inventory.
 */
export function buildBulkRunRequest(
  source: SupportedConnectorSource,
  options: BulkRunOptions = {}
): IngestionJobRequest {
  return {
    source,
    page: DEFAULT_PAGE,
    pageSize: MAX_PAGE_SIZE,
    maxRecords: DEFAULT_MAX_RECORDS,
    searchTerm: DEFAULT_SEARCH_TERM,
    materializeToInventory: options.materializeToInventory !== false,
    detectHexFromImage: options.detectHexFromImage !== false,
    detectHexOnSuspiciousOnly: false,
    overwriteDetectedHex: options.overwriteDetectedHex === true,
    collectTrainingData: false,
    exhaustive: true,
  };
}

/**
 * The request echoed into `ingestion_job.metrics_json`. `triggeredByUserId` is the admin who
 * queued the job, or null for a system-started run (then `triggeredBy` names the system).
 */
export function buildRequestedMetrics(
  request: IngestionJobRequest,
  userId: number | null,
  triggeredBy?: string
): Record<string, unknown> {
  return {
    searchTerm: request.searchTerm,
    requestedPage: request.page,
    requestedPageSize: request.pageSize,
    maxRecords: request.maxRecords,
    recentDays: request.recentDays || null,
    materializeToInventory: request.materializeToInventory,
    detectHexFromImage: request.detectHexFromImage,
    detectHexOnSuspiciousOnly: request.detectHexOnSuspiciousOnly,
    overwriteDetectedHex: request.overwriteDetectedHex,
    triggeredByUserId: userId,
    ...(triggeredBy ? { triggeredBy } : {}),
  };
}

export function withPipelineMetrics(
  baseMetrics: Record<string, unknown>,
  status: "queued" | "running" | "succeeded" | "failed",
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
