import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { deleteBatchFile, listBatchInputFiles } from "../lib/azure-openai-batch";
import { resolveAzureOpenAiConfig } from "../lib/azure-openai-config";
import { runBatchFileCleanupBatch, type BatchFileCleanupOptions } from "../lib/batch-file-cleanup";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { listIngestionBatchFilesInUse } from "../lib/ingestion-repo";
import { trackEvent } from "../lib/telemetry";

const DEFAULT_BATCH_SIZE = 50;
/** Small enough to end inside the 230 s HTTP limit even when most deletes run into their 10 s limit. */
const MAX_BATCH_SIZE = 80;

export function parseBatchFileCleanupBody(raw: unknown): BatchFileCleanupOptions | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const afterCreatedAt = body.afterCreatedAt ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterCreatedAt !== "number" || !Number.isSafeInteger(afterCreatedAt) || afterCreatedAt < 0) {
    return "afterCreatedAt must be a non-negative integer (Unix seconds)";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") {
    return "dryRun must be a boolean";
  }
  return { afterCreatedAt, limit, dryRun };
}

/**
 * POST /api/ingestion-admin/batch-files/cleanup — delete this app's old hex-detection batch input
 * files from the Azure OpenAI account (rules: `lib/batch-file-cleanup.ts`).
 *
 * Admin-only. Dry run unless the body says `"dryRun": false`. The caller repeats with
 * `nextAfterCreatedAt` until it is null (`scripts/cleanup-batch-files.cjs` does the loop).
 */
export async function cleanupBatchFiles(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  if (!resolveAzureOpenAiConfig({ deploymentEnvKeys: ["AZURE_OPENAI_DEPLOYMENT_HEX_BATCH", "AZURE_OPENAI_DEPLOYMENT_HEX", "AZURE_OPENAI_DEPLOYMENT"] }).isValid) {
    return { status: 503, jsonBody: { error: "Azure OpenAI is not configured" } };
  }

  let rawBody: unknown = {};
  try {
    const text = await request.text();
    rawBody = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const parsed = parseBatchFileCleanupBody(rawBody);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  let result: Awaited<ReturnType<typeof runBatchFileCleanupBatch>>;
  try {
    result = await runBatchFileCleanupBatch(
      { now: Date.now, listFiles: listBatchInputFiles, fileIdsInUse: listIngestionBatchFilesInUse, deleteFile: deleteBatchFile },
      parsed
    );
  } catch (error) {
    return internalServerError(context, error, "Batch file cleanup failed", "ingestion-admin.batch-files");
  }

  context.log(
    `[batch-files-admin] after=${parsed.afterCreatedAt} dryRun=${parsed.dryRun} scanned=${result.scanned} inUse=${result.keptInUse} deleted=${result.deleted} failed=${result.failed}`
  );
  trackEvent("batch_file_cleanup.batch", {
    dryRun: String(parsed.dryRun),
    scanned: String(result.scanned),
    deleted: String(result.deleted),
    failed: String(result.failed),
  });
  return { status: 200, jsonBody: result };
}

app.http("ingestion-admin-batch-files", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion-admin/batch-files/cleanup",
  handler: withCors(withAdmin(async (request, context) => cleanupBatchFiles(request, context))),
});
