import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  BARCODE_INPUT_MAX_LENGTH,
  type BarcodeCandidateRequest,
  type BarcodeCandidatesResponse,
  type BarcodeConflictsResponse,
  type BarcodeExpectation,
  type BarcodeLookupResponse,
} from "swatchwatch-shared";
import type { PoolClient } from "pg";
import { withAdmin } from "../lib/auth";
import { parseBarcodeBackfillBody, runBarcodeBackfillBatch } from "../lib/barcode-backfill";
import {
  BarcodeAdminError,
  dismissCandidate,
  loadCandidates,
  loadConflicts,
  loadCoverage,
  lookupBarcode,
  moveBarcode,
  promoteCandidate,
  promotionMinUsers,
  retireBarcode,
} from "../lib/barcodes-admin";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { parsePagingNumber } from "../lib/polish-request";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import { trackEvent } from "../lib/telemetry";

/**
 * POST /api/barcodes-admin/backfill — build catalog `barcode` rows from stored connector
 * products (`external_product` GTIN + variant barcodes) through `shade_source_product`.
 *
 * Admin-only. Dry run unless the body says `"dryRun": false` (a dry run executes the same
 * statements and rolls them back, so its report is exact). Keyset-paginated: `limit`
 * products (default 200, max 1000) after `afterExternalProductId`; repeat with
 * `nextAfterExternalProductId` until it is null (`scripts/backfill-barcodes.cjs` loops).
 * See `lib/barcode-backfill.ts` for the rules (first shade wins, ambiguous products skipped).
 */
export async function backfillBarcodes(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  let rawBody: unknown = {};
  try {
    const text = await request.text();
    rawBody = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const parsed = parseBarcodeBackfillBody(rawBody);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const report = await runBarcodeBackfillBatch({ query, transaction }, parsed);
    context.log(
      `[barcodes-admin] after=${parsed.afterExternalProductId} dryRun=${parsed.dryRun} products=${report.scannedProducts} gtins=${report.gtinsFound} inserted=${report.inserted} conflicts=${report.conflicts.length} ambiguous=${report.ambiguousProducts.length}`
    );
    trackEvent("barcode_backfill.batch", {
      dryRun: String(parsed.dryRun),
      scannedProducts: String(report.scannedProducts),
      gtinsFound: String(report.gtinsFound),
      inserted: String(report.inserted),
      shadesGainingBarcode: String(report.shadesGainingBarcode),
      conflicts: String(report.conflicts.length),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    return internalServerError(context, error, "Barcode backfill batch failed", "barcodes-admin.backfill");
  }
}

app.http("barcodes-admin-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/backfill",
  handler: withCors(withAdmin(async (request, context) => backfillBarcodes(request, context))),
});

// ---------------------------------------------------------------------------
// Barcodes tab (#1023), rules in lib/barcodes-admin.ts. Every answer about learned codes is counts.
// ---------------------------------------------------------------------------

const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

function paging(request: HttpRequest): { page: number; pageSize: number } {
  const params = new URL(request.url).searchParams;
  return {
    page: parsePagingNumber(params.get("page"), 1),
    pageSize: parsePagingNumber(params.get("pageSize"), DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE),
  };
}

type AdminHandler = (request: HttpRequest, context: InvocationContext, adminUserId: number) => Promise<HttpResponseInit>;

/** A read handler: the shared error answer around `load`. */
function adminRead(operation: string, load: (request: HttpRequest) => Promise<HttpResponseInit>): AdminHandler {
  return async (request, context) => {
    context.log(`GET /api/barcodes-admin/${operation}`);
    try {
      return await load(request);
    } catch (error) {
      return internalServerError(context, error, "Failed to load the barcodes", `barcodes-admin.${operation}`);
    }
  };
}

/** GET /api/barcodes-admin/coverage?page=&pageSize= — shared and learned codes per brand. */
const coverage = adminRead("coverage", async (request) => {
  const { page, pageSize } = paging(request);
  return { status: 200, jsonBody: await loadCoverage(query, page, pageSize) };
});

/** GET /api/barcodes-admin/lookup?code= — what one code answers and how many users learned it. */
const lookup = adminRead("lookup", async (request) => {
  const code = (new URL(request.url).searchParams.get("code") ?? "").trim();
  if (!code || code.length > BARCODE_INPUT_MAX_LENGTH || code.includes("\u0000")) {
    return { status: 400, jsonBody: { error: `code must be 1 to ${BARCODE_INPUT_MAX_LENGTH} characters` } };
  }
  const codes = await lookupBarcode(query, code);
  if (!codes) return { status: 400, jsonBody: { error: "That is not a barcode. Type the 8 to 14 digits printed under it." } };
  const body: BarcodeLookupResponse = { codes };
  return { status: 200, jsonBody: body };
});

/** GET /api/barcodes-admin/candidates?page=&pageSize= — learned codes an admin may share. */
const candidates = adminRead("candidates", async (request) => {
  const { page, pageSize } = paging(request);
  const minUsers = promotionMinUsers();
  const found = minUsers === null ? { candidates: [], total: 0 } : await loadCandidates(query, minUsers, page, pageSize);
  const body: BarcodeCandidatesResponse = { minUsers, page, pageSize, ...found };
  return { status: 200, jsonBody: body };
});

/** GET /api/barcodes-admin/conflicts?page=&pageSize= — codes that stand for two polishes. */
const conflicts = adminRead("conflicts", async (request) => {
  const { page, pageSize } = paging(request);
  const minUsers = promotionMinUsers();
  const found = minUsers === null ? { conflicts: [], total: 0 } : await loadConflicts(query, page, pageSize);
  const body: BarcodeConflictsResponse = { minUsers, page, pageSize, ...found };
  return { status: 200, jsonBody: body };
});

const isId = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;

function gtinField(body: Record<string, unknown>): string {
  const { gtin } = body;
  if (typeof gtin !== "string" || !gtin.trim() || gtin.length > BARCODE_INPUT_MAX_LENGTH || gtin.includes("\u0000")) {
    throw new RequestBodyError("gtin must be the stored code");
  }
  return gtin.trim();
}

function shadeIdField(body: Record<string, unknown>): number {
  if (!isId(body.shadeId)) throw new RequestBodyError("shadeId must be a positive integer");
  return body.shadeId;
}

function expectation(body: Record<string, unknown>): BarcodeExpectation {
  const { expectedShadeId, expectedRetired } = body;
  if (expectedShadeId !== null && !isId(expectedShadeId)) {
    throw new RequestBodyError("expectedShadeId must be a positive integer or null");
  }
  if (typeof expectedRetired !== "boolean") throw new RequestBodyError("expectedRetired must be a boolean");
  return { gtin: gtinField(body), expectedShadeId, expectedRetired };
}

function candidate(body: Record<string, unknown>): BarcodeCandidateRequest {
  const { userCount } = body;
  if (!isId(userCount)) throw new RequestBodyError("userCount must be a positive integer");
  return { gtin: gtinField(body), shadeId: shadeIdField(body), userCount };
}

/** A write handler: one transaction, then the code as it is now. */
function adminWrite(
  action: "move" | "retire" | "promote" | "dismiss",
  apply: (client: PoolClient, body: Record<string, unknown>, adminUserId: number) => Promise<void>
): AdminHandler {
  return async (request, context, adminUserId) => {
    context.log(`POST /api/barcodes-admin/${action}`);
    try {
      const body = await readJsonObject(request);
      await transaction((client) => apply(client, body, adminUserId));
      trackEvent("barcode.admin_decision", { action });
      const answer: BarcodeLookupResponse = { codes: (await lookupBarcode(query, gtinField(body))) ?? [] };
      return { status: 200, jsonBody: answer };
    } catch (error) {
      if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
      if (error instanceof BarcodeAdminError) {
        return { status: error.status, jsonBody: { error: error.message, code: error.code } };
      }
      return internalServerError(context, error, "Failed to save the barcode", `barcodes-admin.${action}`);
    }
  };
}

/** POST /api/barcodes-admin/move — points a shared code at another polish, or brings a retired one back. */
const move = adminWrite("move", (client, body, adminUserId) =>
  moveBarcode(client, { ...expectation(body), shadeId: shadeIdField(body) }, adminUserId)
);

/** POST /api/barcodes-admin/retire — takes a shared code out of service. */
const retire = adminWrite("retire", (client, body, adminUserId) => retireBarcode(client, expectation(body), adminUserId));

/** POST /api/barcodes-admin/promote — shares a code several users learned. */
const promote = adminWrite("promote", (client, body, adminUserId) =>
  promoteCandidate(client, candidate(body), adminUserId, promotionMinUsers())
);

/** POST /api/barcodes-admin/dismiss — leaves it private until its count changes. */
const dismiss = adminWrite("dismiss", (client, body, adminUserId) =>
  dismissCandidate(client, candidate(body), adminUserId, promotionMinUsers())
);

app.http("barcodes-admin-coverage", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/coverage",
  handler: withCors(withAdmin(coverage)),
});

app.http("barcodes-admin-lookup", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/lookup",
  handler: withCors(withAdmin(lookup)),
});

app.http("barcodes-admin-candidates", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/candidates",
  handler: withCors(withAdmin(candidates)),
});

app.http("barcodes-admin-conflicts", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/conflicts",
  handler: withCors(withAdmin(conflicts)),
});

app.http("barcodes-admin-move", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/move",
  handler: withCors(withAdmin(move)),
});

app.http("barcodes-admin-retire", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/retire",
  handler: withCors(withAdmin(retire)),
});

app.http("barcodes-admin-promote", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/promote",
  handler: withCors(withAdmin(promote)),
});

app.http("barcodes-admin-dismiss", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "barcodes-admin/dismiss",
  handler: withCors(withAdmin(dismiss)),
});
