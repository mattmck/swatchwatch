import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { hasRunnableConnector, isSupportedSource } from "../lib/connectors/factories";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { applyHexCopy, exportHexes, parseHexCopyItems } from "../lib/hex-copy";
import { withCors } from "../lib/http";
import { createIngestionCatalogCache, type CatalogSnapshotInfo } from "../lib/ingestion-catalog-cache";
import { INGESTION_JOB_QUEUE_NAME, sendIngestionQueueMessage, type IngestionJobRequest } from "../lib/ingestion-continuation";
import {
  buildBulkRunRequest,
  buildRequestedMetrics,
  JOB_TYPE_CONNECTOR_VERIFY,
  withPipelineMetrics,
} from "../lib/ingestion-job-request";
import { createIngestionJob, getDataSourceByName, markIngestionJobFailed } from "../lib/ingestion-repo";
import { refuseIfDisabled } from "../lib/ingestion-run-guard";
import { exportListings, loadListingKeys, MAX_TRANSFER_PRODUCTS, newListings } from "../lib/listing-transfer";
import { invalidateCatalogWideCaches } from "../lib/polish-cache";
import { trackEvent } from "../lib/telemetry";

/**
 * Moves catalog data between environments (production is the ground truth): polishes only one of
 * them has, as store listings the other imports, and colors the current AI model read. An admin
 * carries the exported JSON from one site to the other; the environments never call each other.
 */

const DEFAULT_PAGE = 500;
const MAX_PAGE = 1000;

function readPage(request: HttpRequest): { after: number; limit: number } | null {
  const after = Number(request.query.get("after") ?? 0);
  const limit = Number(request.query.get("limit") ?? DEFAULT_PAGE);
  const valid = Number.isSafeInteger(after) && after >= 0 && Number.isInteger(limit) && limit >= 1 && limit <= MAX_PAGE;
  return valid ? { after, limit } : null;
}

const badPage = (): HttpResponseInit => ({
  status: 400,
  jsonBody: { error: `after must be a non-negative integer, limit an integer between 1 and ${MAX_PAGE}` },
});

async function readBody(request: HttpRequest): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** GET /api/ingestion/listing-keys — the store listings and polishes this environment has. */
export async function getListingKeys(_request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  try {
    return { status: 200, jsonBody: await loadListingKeys(query) };
  } catch (error) {
    return internalServerError(context, error, "Failed to load listing keys", "ingestion.listing-keys");
  }
}

/**
 * GET /api/ingestion/listings?after=&limit= — the stored store listings of active catalog polishes;
 * POST — `{ source, products, dryRun }` queues an import of products another environment exported.
 */
export async function transferListings(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  if (request.method === "GET") {
    const page = readPage(request);
    if (!page) return badPage();
    try {
      return { status: 200, jsonBody: await exportListings(query, { afterId: page.after, limit: page.limit }) };
    } catch (error) {
      return internalServerError(context, error, "Failed to export listings", "ingestion.listings-export");
    }
  }

  const body = await readBody(request);
  if (!body) return { status: 400, jsonBody: { error: "Request body must be a JSON object" } };
  const { source: name, products, dryRun = true } = body;
  if (typeof name !== "string" || !isSupportedSource(name) || !hasRunnableConnector(name)) {
    return { status: 400, jsonBody: { error: "source must be a store the importer can run" } };
  }
  if (
    !Array.isArray(products) ||
    products.length === 0 ||
    products.length > MAX_TRANSFER_PRODUCTS ||
    !products.every((product) => product && typeof product === "object" && !Array.isArray(product))
  ) {
    return { status: 400, jsonBody: { error: `products must be an array of 1 to ${MAX_TRANSFER_PRODUCTS} store products` } };
  }
  if (typeof dryRun !== "boolean") return { status: 400, jsonBody: { error: "dryRun must be a boolean" } };

  let jobId: number | null = null;
  let requestedMetrics: Record<string, unknown> = {};
  try {
    const source = await getDataSourceByName(name);
    if (!source) return { status: 404, jsonBody: { error: `Data source '${name}' not found` } };
    const refused = refuseIfDisabled(name, source);
    if (refused) return refused;

    const fresh = await newListings(query, source.dataSourceId, name, products as Record<string, unknown>[]);
    const counts = { received: products.length, known: fresh.known, invalid: fresh.invalid, toImport: fresh.products.length };
    if (dryRun || fresh.products.length === 0) return { status: 200, jsonBody: { dryRun, ...counts, jobId: null } };

    const bulkRequest = buildBulkRunRequest(name);
    requestedMetrics = { ...buildRequestedMetrics(bulkRequest, adminUserId), savedListings: fresh.products.length };
    const queuedAt = new Date().toISOString();
    const job = await createIngestionJob(
      source.dataSourceId,
      JOB_TYPE_CONNECTOR_VERIFY,
      withPipelineMetrics(requestedMetrics, "queued", "queued", { queuedAt, queueName: INGESTION_JOB_QUEUE_NAME }),
      "queued"
    );
    jobId = job.jobId;

    let saved: CatalogSnapshotInfo | null = null;
    const cache = createIngestionCatalogCache({
      jobId,
      source: name,
      snapshot: null,
      onSnapshotSaved: (snapshot) => { saved = snapshot; },
    });
    await cache.save(fresh.products);
    if (!saved) throw new Error("The product list could not be saved (CONNECTOR_RAW_CONTAINER)");

    const jobRequest: IngestionJobRequest = { ...bulkRequest, savedListings: saved };
    await sendIngestionQueueMessage({ jobId, userId: adminUserId, queuedAt, request: jobRequest, requestedMetrics });
    trackEvent("ingestion.saved_listings", { jobId, source: name, products: fresh.products.length, adminUserId });
    return { status: 202, jsonBody: { dryRun, ...counts, jobId } };
  } catch (error) {
    if (jobId !== null) {
      await markIngestionJobFailed(
        jobId,
        "The import of saved listings could not be queued",
        withPipelineMetrics(requestedMetrics, "failed", "queue_enqueue_failed")
      ).catch((markError) => context.error("Failed to mark the job failed:", markError));
    }
    return internalServerError(context, error, "Failed to import listings", "ingestion.listings-import");
  }
}

/** The deployments that hold the current color model: single calls and the batch one imports use. */
const colorDeployments = (): string[] =>
  [process.env.AZURE_OPENAI_DEPLOYMENT_HEX, process.env.AZURE_OPENAI_DEPLOYMENT_HEX_BATCH]
    .map((name) => name?.trim() ?? "")
    .filter(Boolean);

/**
 * GET /api/polishes-admin/hex-copy?after=&limit= — colors the current AI model read, with the store
 * listings that identify each polish; POST — `{ items, dryRun }` writes them to the same polishes here.
 */
export async function copyHexes(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  try {
    if (request.method === "GET") {
      const page = readPage(request);
      if (!page) return badPage();
      const models = colorDeployments();
      return { status: 200, jsonBody: await exportHexes(query, { afterShadeId: page.after, limit: page.limit, models }) };
    }
    const body = await readBody(request);
    if (!body) return { status: 400, jsonBody: { error: "Request body must be a JSON object" } };
    const { dryRun = true } = body;
    if (typeof dryRun !== "boolean") return { status: 400, jsonBody: { error: "dryRun must be a boolean" } };
    const items = parseHexCopyItems(body.items);
    if (typeof items === "string") return { status: 400, jsonBody: { error: items } };

    const result = await applyHexCopy(query, items, dryRun, transaction);
    if (!dryRun && result.updated > 0) {
      await invalidateCatalogWideCaches(result.changes.map((change) => change.shadeId));
    }
    trackEvent("hex_copy.batch", {
      dryRun: String(dryRun),
      received: String(result.received),
      unmatched: String(result.unmatched),
      updated: String(result.updated),
    });
    return { status: 200, jsonBody: result };
  } catch (error) {
    return internalServerError(context, error, "Color copy failed", "polishes-admin.hex-copy");
  }
}

app.http("ingestion-listing-keys", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/listing-keys",
  handler: withCors(withAdmin(async (request, context) => getListingKeys(request, context))),
});

app.http("ingestion-listings", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion/listings",
  handler: withCors(withAdmin(async (request, context, adminUserId) => transferListings(request, context, adminUserId))),
});

app.http("polishes-admin-hex-copy", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes-admin/hex-copy",
  handler: withCors(withAdmin(async (request, context) => copyHexes(request, context))),
});
