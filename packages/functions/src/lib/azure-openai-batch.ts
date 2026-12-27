import {
  buildHexDetectionRequestPayload,
  loadDetectionFinishCatalog,
  HEX_DETECTION_METHOD_VISION_DIRECT,
  parseHexDetectionContent,
  parseHexDetectionTokenUsage,
  PROMPT_VERSION,
  type HexDetectionResult,
  type HexDetectionOptions,
  type HexDetectionTokenUsage,
} from "./ai-color-detection";
import { resolveAzureOpenAiConfig } from "./azure-openai-config";
import { applyChatCompletionModelParams } from "./azure-openai-request";
import type { FinishCatalog } from "./finishes";

const DEFAULT_BATCH_API_VERSION = "2025-03-01-preview";
const DEFAULT_BATCH_COMPLETION_WINDOW = "24h";
const REQUEST_TIMEOUT_MS = 30000;
const DELETE_TIMEOUT_MS = 10000;
/**
 * Azure keeps at most 500 files without an expiry and refuses every batch after that. 14 days is the
 * shortest expiry it accepts and far longer than a batch normally takes (24 h window).
 */
const BATCH_FILE_EXPIRY = { anchor: "created_at", seconds: 1_209_600 } as const;
/** The most files one list request returns. */
const MAX_LISTED_FILES = 10_000;

export interface VisionHexBatchRequest {
  customId: string;
  imageUrlOrDataUri: string;
  vendorContext?: HexDetectionOptions["vendorContext"];
}

export interface SubmittedVisionHexBatch {
  batchId: string;
  inputFileId: string;
  requestCount: number;
  submittedAt: string;
  /** Deployment the batch was submitted to (recorded as `detected_hex_model` when results apply). */
  deployment: string;
  /** `PROMPT_VERSION` the requests were built with. */
  promptVersion: string;
}

/**
 * Provenance captured at submission time and stored in the job's `aiBatch`
 * metrics, so the poller stamps results with the deployment/prompt that actually
 * produced them even if the environment changes before the batch completes.
 */
export interface VisionHexBatchProvenance {
  deployment: string | null;
  promptVersion: string | null;
}

export interface VisionHexBatchStatus {
  id: string;
  status: string;
  outputFileId: string | null;
  errorFileId: string | null;
  requestCounts: {
    total: number;
    completed: number;
    failed: number;
  } | null;
  raw: Record<string, unknown>;
}

export interface VisionHexBatchOutputRow {
  customId: string;
  content: string | null;
  statusCode: number | null;
  error: string | null;
  usage: HexDetectionTokenUsage | null;
  /** `response.body.model` from the batch output line (model id, not the deployment name). */
  model: string | null;
}

export interface VisionHexBatchDetection {
  customId: string;
  detection: HexDetectionResult | null;
  error: string | null;
  usage: HexDetectionTokenUsage | null;
}

interface AzureOpenAiBatchConfig {
  endpoint: string;
  apiKey: string | null;
  deployment: string;
  apiVersion: string;
}

function getBatchConfig(): AzureOpenAiBatchConfig {
  const resolved = resolveAzureOpenAiConfig({
    deploymentEnvKeys: [
      "AZURE_OPENAI_DEPLOYMENT_HEX_BATCH",
      "AZURE_OPENAI_DEPLOYMENT_HEX",
      "AZURE_OPENAI_DEPLOYMENT",
    ],
  });
  const apiVersion =
    process.env.AZURE_OPENAI_BATCH_API_VERSION?.trim() || DEFAULT_BATCH_API_VERSION;

  if (!resolved.isValid || !resolved.endpoint || !resolved.deployment) {
    throw new Error(
      "Azure OpenAI batch configuration is incomplete (AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_KEY, AZURE_OPENAI_DEPLOYMENT_HEX_BATCH|AZURE_OPENAI_DEPLOYMENT_HEX|AZURE_OPENAI_DEPLOYMENT)."
    );
  }

  return {
    endpoint: resolved.endpoint,
    apiKey: resolved.apiKey,
    deployment: resolved.deployment,
    apiVersion,
  };
}

function buildAuthHeaders(cfg: AzureOpenAiBatchConfig): Record<string, string> {
  if (cfg.apiKey) {
    return { "api-key": cfg.apiKey };
  }

  return {};
}

function parseErrorBody(bodyText: string): string {
  if (!bodyText) {
    return "(empty response body)";
  }

  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>;
    const error = parsed.error;
    if (error && typeof error === "object") {
      const row = error as Record<string, unknown>;
      const message = typeof row.message === "string" ? row.message : null;
      const code = typeof row.code === "string" ? row.code : null;
      if (message && code) {
        return `${code}: ${message}`;
      }
      if (message) {
        return message;
      }
    }
  } catch {
    // Fall back to plain text below.
  }

  return bodyText.length > 500 ? `${bodyText.slice(0, 500)}…` : bodyText;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function parseBatchApiResponse<T>(response: Response, action: string): Promise<T> {
  const bodyText = await response.text();

  if (!response.ok) {
    throw new Error(
      `Azure OpenAI batch ${action} failed (${response.status}): ${parseErrorBody(bodyText)}`
    );
  }

  try {
    return JSON.parse(bodyText) as T;
  } catch (error) {
    throw new Error(
      `Azure OpenAI batch ${action} returned invalid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
}

function toJsonlLine(request: VisionHexBatchRequest, deployment: string, finishCatalog: FinishCatalog): string {
  // Batch lines name the batch deployment, so a gpt-5 / o-series one gets its own token fields.
  const { payload } = applyChatCompletionModelParams(
    buildHexDetectionRequestPayload(
      request.imageUrlOrDataUri,
      { vendorContext: request.vendorContext, finishCatalog },
      false
    ),
    deployment
  );
  const body = {
    model: deployment,
    ...payload,
  };

  return JSON.stringify({
    custom_id: request.customId,
    method: "POST",
    url: "/chat/completions",
    body,
  });
}

export async function submitVisionHexBatch(
  requests: VisionHexBatchRequest[]
): Promise<SubmittedVisionHexBatch> {
  if (!requests.length) {
    throw new Error("submitVisionHexBatch requires at least one request");
  }

  const cfg = getBatchConfig();
  // Loaded once per batch: every request in the batch offers the same runtime finish list.
  const finishCatalog = await loadDetectionFinishCatalog({
    onLog: (level, message, data) => {
      if (level !== "info") console.warn(message, data ?? "");
    },
  });
  const jsonl = `${requests.map((request) => toJsonlLine(request, cfg.deployment, finishCatalog)).join("\n")}\n`;

  const uploadUrl = `${cfg.endpoint}/openai/files?api-version=${cfg.apiVersion}`;
  const form = new FormData();
  form.append("purpose", "batch");
  form.append("expires_after.anchor", BATCH_FILE_EXPIRY.anchor);
  form.append("expires_after.seconds", String(BATCH_FILE_EXPIRY.seconds));
  form.append(
    "file",
    new Blob([jsonl], { type: "application/jsonl" }),
    `hex-detection-${Date.now()}.jsonl`
  );

  const uploadResponse = await fetchWithTimeout(uploadUrl, {
    method: "POST",
    headers: buildAuthHeaders(cfg),
    body: form,
  });

  const uploadBody = await parseBatchApiResponse<{ id?: string }>(
    uploadResponse,
    "file upload"
  );
  const inputFileId = typeof uploadBody.id === "string" ? uploadBody.id : null;
  if (!inputFileId) {
    throw new Error("Azure OpenAI batch file upload response missing file id");
  }

  const createUrl = `${cfg.endpoint}/openai/batches?api-version=${cfg.apiVersion}`;
  const createResponse = await fetchWithTimeout(createUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...buildAuthHeaders(cfg),
    },
    body: JSON.stringify({
      input_file_id: inputFileId,
      endpoint: "/chat/completions",
      completion_window:
        process.env.AZURE_OPENAI_BATCH_COMPLETION_WINDOW?.trim() ||
        DEFAULT_BATCH_COMPLETION_WINDOW,
      output_expires_after: BATCH_FILE_EXPIRY,
      metadata: {
        purpose: "swatchwatch_hex_detection",
        request_count: String(requests.length),
      },
    }),
  });

  const createBody = await parseBatchApiResponse<{ id?: string }>(
    createResponse,
    "creation"
  );
  const batchId = typeof createBody.id === "string" ? createBody.id : null;
  if (!batchId) {
    throw new Error("Azure OpenAI batch create response missing batch id");
  }

  return {
    batchId,
    inputFileId,
    requestCount: requests.length,
    submittedAt: new Date().toISOString(),
    deployment: cfg.deployment,
    promptVersion: PROMPT_VERSION,
  };
}

export async function getVisionHexBatchStatus(
  batchId: string
): Promise<VisionHexBatchStatus> {
  if (!batchId || !batchId.trim()) {
    throw new Error("Batch id is required");
  }

  const cfg = getBatchConfig();
  const response = await fetchWithTimeout(
    `${cfg.endpoint}/openai/batches/${encodeURIComponent(batchId)}?api-version=${cfg.apiVersion}`,
    {
      method: "GET",
      headers: buildAuthHeaders(cfg),
    }
  );

  const body = await parseBatchApiResponse<Record<string, unknown>>(
    response,
    "status lookup"
  );

  const requestCountsRaw =
    body.request_counts && typeof body.request_counts === "object"
      ? (body.request_counts as Record<string, unknown>)
      : null;

  const requestCounts = requestCountsRaw
    ? {
        total: Number(requestCountsRaw.total || 0),
        completed: Number(requestCountsRaw.completed || 0),
        failed: Number(requestCountsRaw.failed || 0),
      }
    : null;

  return {
    id: typeof body.id === "string" ? body.id : batchId,
    status: typeof body.status === "string" ? body.status : "unknown",
    outputFileId: typeof body.output_file_id === "string" ? body.output_file_id : null,
    errorFileId: typeof body.error_file_id === "string" ? body.error_file_id : null,
    requestCounts,
    raw: body,
  };
}

export async function downloadBatchFileContent(fileId: string): Promise<string> {
  if (!fileId || !fileId.trim()) {
    throw new Error("Batch file id is required");
  }

  const cfg = getBatchConfig();
  const response = await fetchWithTimeout(
    `${cfg.endpoint}/openai/files/${encodeURIComponent(fileId)}/content?api-version=${cfg.apiVersion}`,
    {
      method: "GET",
      headers: buildAuthHeaders(cfg),
    }
  );

  if (!response.ok) {
    const details = parseErrorBody(await response.text());
    throw new Error(
      `Azure OpenAI batch file download failed (${response.status}): ${details}`
    );
  }

  return response.text();
}

export interface AzureBatchFile {
  id: string;
  filename: string;
  purpose: string;
  /** Unix seconds. */
  createdAt: number;
  expiresAt: number | null;
  bytes: number | null;
}

/** The account's batch input files, oldest first. An entry without an id or creation time is left out. */
export async function listBatchInputFiles(): Promise<AzureBatchFile[]> {
  const cfg = getBatchConfig();
  const params = new URLSearchParams({
    purpose: "batch",
    order: "asc",
    limit: String(MAX_LISTED_FILES),
    "api-version": cfg.apiVersion,
  });
  const response = await fetchWithTimeout(`${cfg.endpoint}/openai/files?${params}`, {
    method: "GET",
    headers: buildAuthHeaders(cfg),
  });
  const body = await parseBatchApiResponse<{ data?: Record<string, unknown>[] }>(response, "file list");
  return (Array.isArray(body.data) ? body.data : []).flatMap((row) =>
    typeof row.id === "string" && typeof row.created_at === "number"
      ? [
          {
            id: row.id,
            filename: typeof row.filename === "string" ? row.filename : "",
            purpose: typeof row.purpose === "string" ? row.purpose : "",
            createdAt: row.created_at,
            expiresAt: typeof row.expires_at === "number" ? row.expires_at : null,
            bytes: typeof row.bytes === "number" ? row.bytes : null,
          },
        ]
      : []
  );
}

/** Deletes a file from the account; one that is already gone is not an error. */
export async function deleteBatchFile(fileId: string): Promise<void> {
  const cfg = getBatchConfig();
  const response = await fetchWithTimeout(
    `${cfg.endpoint}/openai/files/${encodeURIComponent(fileId)}?api-version=${cfg.apiVersion}`,
    { method: "DELETE", headers: buildAuthHeaders(cfg) },
    DELETE_TIMEOUT_MS
  );
  if (response.ok || response.status === 404) return;
  throw new Error(
    `Azure OpenAI batch file delete failed (${response.status}): ${parseErrorBody(await response.text())}`
  );
}

function parseJsonLine(line: string): Record<string, unknown> | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function parseOutputBodyContent(value: unknown): string | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  const row = value as Record<string, unknown>;
  const choices = Array.isArray(row.choices) ? row.choices : [];
  const first = choices[0];
  if (!first || typeof first !== "object") {
    return null;
  }

  const message = (first as Record<string, unknown>).message;
  if (!message || typeof message !== "object") {
    return null;
  }

  const content = (message as Record<string, unknown>).content;
  return typeof content === "string" ? content : null;
}

function parseErrorMessage(value: unknown): string | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const row = value as Record<string, unknown>;
  if (typeof row.message === "string" && row.message.trim()) {
    return row.message.trim();
  }
  if (typeof row.code === "string" && row.code.trim()) {
    return row.code.trim();
  }
  return null;
}

/**
 * `custom_id → image_url` from the JSONL that was *submitted* to Azure (the batch input
 * file, `toJsonlLine`): the exact image each row's model call was shown. The poller
 * downloads it when `HEX_DETECTION_SNAP_ENABLED` is on so the snap step measures the
 * same image, rather than whatever the shade's primary image is by the time the batch
 * completes. Rows without a readable image URL are left out.
 */
export function parseVisionHexBatchInputImages(jsonl: string): Map<string, string> {
  const images = new Map<string, string>();

  for (const rawLine of jsonl.split(/\r?\n/)) {
    const parsed = parseJsonLine(rawLine);
    if (!parsed) continue;

    const customId =
      typeof parsed.custom_id === "string" && parsed.custom_id.trim().length > 0
        ? parsed.custom_id.trim()
        : null;
    if (!customId) continue;

    const body = parsed.body && typeof parsed.body === "object" ? (parsed.body as Record<string, unknown>) : null;
    const messages = Array.isArray(body?.messages) ? (body!.messages as unknown[]) : [];
    for (const message of messages) {
      const content = (message as Record<string, unknown> | null)?.content;
      if (!Array.isArray(content)) continue;
      for (const part of content as unknown[]) {
        const record = part as Record<string, unknown> | null;
        if (record?.type !== "image_url") continue;
        const imageUrl = record.image_url as Record<string, unknown> | null;
        if (typeof imageUrl?.url === "string" && imageUrl.url.trim()) {
          images.set(customId, imageUrl.url.trim());
          break;
        }
      }
      if (images.has(customId)) break;
    }
  }

  return images;
}

export function parseVisionHexBatchOutput(
  jsonl: string
): VisionHexBatchOutputRow[] {
  const rows: VisionHexBatchOutputRow[] = [];

  for (const rawLine of jsonl.split(/\r?\n/)) {
    const parsed = parseJsonLine(rawLine);
    if (!parsed) {
      continue;
    }

    const customId =
      typeof parsed.custom_id === "string" && parsed.custom_id.trim().length > 0
        ? parsed.custom_id.trim()
        : null;
    if (!customId) {
      continue;
    }

    const response =
      parsed.response && typeof parsed.response === "object"
        ? (parsed.response as Record<string, unknown>)
        : null;
    const error =
      parsed.error && typeof parsed.error === "object"
        ? (parsed.error as Record<string, unknown>)
        : null;

    const statusCode =
      response && typeof response.status_code === "number"
        ? response.status_code
        : null;
    const responseBody = response?.body;
    const responseUsage =
      responseBody && typeof responseBody === "object"
        ? parseHexDetectionTokenUsage(
            (responseBody as Record<string, unknown>).usage
          )
        : null;

    const responseModel =
      responseBody && typeof responseBody === "object"
        ? (responseBody as Record<string, unknown>).model
        : null;

    rows.push({
      customId,
      statusCode,
      content: parseOutputBodyContent(responseBody),
      error: parseErrorMessage(error) || parseErrorMessage(responseBody),
      usage: responseUsage,
      model:
        typeof responseModel === "string" && responseModel.trim().length > 0
          ? responseModel.trim()
          : null,
    });
  }

  return rows;
}

/**
 * Parse batch output rows into detections. Each detection carries provenance:
 * `method` is always `vision-direct`, `model` is the submitting deployment when
 * known (falling back to the model id Azure echoed in the output row), and
 * `promptVersion` is the one recorded at submission (falling back to the current
 * `PROMPT_VERSION`).
 */
export async function parseVisionHexBatchDetections(
  rows: VisionHexBatchOutputRow[],
  provenance?: Partial<VisionHexBatchProvenance> | null
): Promise<VisionHexBatchDetection[]> {
  const detections: VisionHexBatchDetection[] = [];

  for (const row of rows) {
    if (row.content) {
      const parsed = await parseHexDetectionContent(
        row.content,
        `batch:${row.customId}`,
        undefined,
        row.usage
      );
      const detection: HexDetectionResult = {
        ...parsed,
        method: HEX_DETECTION_METHOD_VISION_DIRECT,
        model: provenance?.deployment?.trim() || row.model || null,
        promptVersion: provenance?.promptVersion?.trim() || PROMPT_VERSION,
      };
      detections.push({
        customId: row.customId,
        detection,
        error: row.error,
        usage: row.usage,
      });
      continue;
    }

    detections.push({
      customId: row.customId,
      detection: null,
      error: row.error || "Missing completion content",
      usage: row.usage,
    });
  }

  return detections;
}
