import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { query, transaction } from "../lib/db";
import { parseCollectionNameBody, runCollectionNameBatch } from "../lib/collection-names";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { parseNameDuplicateBody, runNameDuplicateBatch } from "../lib/name-duplicates";
import { invalidateCatalogWideCaches, invalidatePolishCachesForUser } from "../lib/polish-cache";
import { parseCodeNameRepairBody, runCodeNameRepairBatch } from "../lib/retailer-code-names";
import { parseSplitBrandBody, runSplitBrandBatch } from "../lib/split-brands";
import { trackEvent } from "../lib/telemetry";

async function readJsonBody(request: HttpRequest): Promise<{ body: unknown } | { error: HttpResponseInit }> {
  try {
    const text = await request.text();
    return { body: text.trim() ? JSON.parse(text) : {} };
  } catch {
    return { error: { status: 400, jsonBody: { error: "Request body must be valid JSON" } } };
  }
}

/** Shared shades changed: drop the catalog-wide caches and those of the users whose inventory moved. */
async function invalidateAfterCatalogChange(changedShadeIds: number[], affectedUserIds: number[]): Promise<void> {
  if (changedShadeIds.length === 0) return;
  await invalidateCatalogWideCaches(changedShadeIds);
  for (const userId of affectedUserIds) {
    await invalidatePolishCachesForUser(userId, changedShadeIds);
  }
}

/** The audit actions these jobs write come with migration 20261110150000000 (and 20261026045216957). */
function missingAuditAction(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string } | null;
  return pgError?.code === "23514" && pgError.constraint === "admin_audit_event_action_check";
}

/**
 * POST /api/shades-admin/retailer-code-names/backfill — rename the retailer shades stored under a
 * vendor code ("#Zp1300") to the shade name their listing title parses to now ("Merritt", #552).
 *
 * Admin-only. Dry run unless the body says `"dryRun": false` (a dry run executes the same
 * statements and rolls them back, so its report is exact). Keyset-paginated: `limit` code-named
 * shades (default 200, max 1000) after `afterShadeId`; repeat with `nextAfterShadeId` until it is
 * null (`scripts/backfill-retailer-code-names.cjs` loops). Never merges: run the name-duplicates
 * job afterwards. Rules in `lib/retailer-code-names.ts`.
 */
export async function backfillRetailerCodeNames(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = parseCodeNameRepairBody(read.body);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const { changedShadeIds, affectedUserIds, ...report } = await runCodeNameRepairBatch(
      { query, transaction },
      { ...parsed, adminUserId }
    );
    await invalidateAfterCatalogChange(changedShadeIds, affectedUserIds);
    context.log(
      `[retailer-code-names] after=${parsed.afterShadeId} dryRun=${parsed.dryRun} scanned=${report.scanned} renamed=${report.renamed} sameName=${report.renamedWithSameNameShade} skipped=${report.skipped.length}`
    );
    trackEvent("retailer_code_names.batch", {
      dryRun: String(parsed.dryRun),
      scanned: String(report.scanned),
      renamed: String(report.renamed),
      skipped: String(report.skipped.length),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    if (missingAuditAction(error)) {
      return { status: 503, jsonBody: { error: "The catalog correction audit migration is not applied yet" } };
    }
    return internalServerError(context, error, "Retailer code-name repair batch failed", "shades-admin.retailer-code-names");
  }
}

/**
 * POST /api/shades-admin/name-duplicates/backfill — merge the duplicate shades a brand has under
 * one name key (`shade.name_key`, #552): retailer copies into the brand-store shade, or into one
 * retailer copy when the brand store has none.
 *
 * Admin-only. Dry run unless the body says `"dryRun": false` (a dry run executes the same
 * statements and rolls them back, so its report is exact). Keyset-paginated: `limit` brands with
 * a duplicate group (default 10, max 100) after `afterBrandId`; repeat with `nextAfterBrandId`
 * until it is null (`scripts/dedupe-name-duplicates.cjs` loops). No shade is deleted. Rules in
 * `lib/name-duplicates.ts`.
 */
export async function backfillNameDuplicates(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = parseNameDuplicateBody(read.body);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const { changedShadeIds, affectedUserIds, ...report } = await runNameDuplicateBatch(
      { query, transaction },
      { ...parsed, adminUserId }
    );
    await invalidateAfterCatalogChange(changedShadeIds, affectedUserIds);
    context.log(
      `[name-duplicates] after=${parsed.afterBrandId} dryRun=${parsed.dryRun} brands=${report.scannedBrands} groups=${report.duplicateGroups} merged=${report.merged} kept=${report.keptShades.length} skipped=${report.skippedGroups.length}`
    );
    trackEvent("name_duplicates.batch", {
      dryRun: String(parsed.dryRun),
      scannedBrands: String(report.scannedBrands),
      duplicateGroups: String(report.duplicateGroups),
      merged: String(report.merged),
      kept: String(report.keptShades.length),
      skippedGroups: String(report.skippedGroups.length),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    if (missingAuditAction(error)) {
      return { status: 503, jsonBody: { error: "The catalog merge audit migration is not applied yet" } };
    }
    return internalServerError(context, error, "Name-key dedupe batch failed", "shades-admin.name-duplicates");
  }
}

/**
 * POST /api/shades-admin/split-brands/backfill — merge the shades left under another spelling of a
 * brand ("CG", "ColorClub") into the same polish under the brand itself.
 *
 * Admin-only. Dry run unless the body says `"dryRun": false` (a dry run executes the same
 * statements and rolls them back, so its report is exact). Keyset-paginated: `limit` spellings
 * (default 10, max 50) after `afterBrandId`; repeat with `nextAfterBrandId` until it is null
 * (`scripts/dedupe-split-brands.cjs` loops). No shade is deleted. Rules in `lib/split-brands.ts`.
 */
export async function backfillSplitBrands(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = parseSplitBrandBody(read.body);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const { changedShadeIds, affectedUserIds, ...report } = await runSplitBrandBatch(
      { query, transaction },
      { ...parsed, adminUserId }
    );
    await invalidateAfterCatalogChange(changedShadeIds, affectedUserIds);
    context.log(
      `[split-brands] after=${parsed.afterBrandId} dryRun=${parsed.dryRun} brands=${report.scannedBrands} shades=${report.shadesScanned} merged=${report.merged} kept=${report.keptShades.length} unpaired=${report.unpaired}`
    );
    trackEvent("split_brands.batch", {
      dryRun: String(parsed.dryRun),
      scannedBrands: String(report.scannedBrands),
      shadesScanned: String(report.shadesScanned),
      merged: String(report.merged),
      kept: String(report.keptShades.length),
      unpaired: String(report.unpaired),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    if (missingAuditAction(error)) {
      return { status: 503, jsonBody: { error: "The catalog merge audit migration is not applied yet" } };
    }
    return internalServerError(context, error, "Split brand cleanup batch failed", "shades-admin.split-brands");
  }
}

/**
 * POST /api/shades-admin/collection-names/backfill — split the retailer shades named after a
 * collection ("OPIcons Spring 2026") into the polishes their listing titles name (#552).
 *
 * Admin-only. Dry run unless the body says `"dryRun": false`. Keyset-paginated: `limit`
 * collection-named shades (default 50, max 200) after `afterShadeId`; repeat with
 * `nextAfterShadeId` until it is null. Shades in use or edited are listed and left alone; the old
 * shade is excluded, never deleted. Rules in `lib/collection-names.ts`.
 */
export async function backfillCollectionNames(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const read = await readJsonBody(request);
  if ("error" in read) return read.error;
  const parsed = parseCollectionNameBody(read.body);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const { changedShadeIds, ...report } = await runCollectionNameBatch({ query, transaction }, { ...parsed, adminUserId });
    await invalidateAfterCatalogChange(changedShadeIds, []);
    context.log(
      `[collection-names] after=${parsed.afterShadeId} dryRun=${parsed.dryRun} scanned=${report.scanned} split=${report.split} created=${report.shadesCreated} skipped=${report.skipped.length}`
    );
    trackEvent("collection_names.batch", {
      dryRun: String(parsed.dryRun),
      scanned: String(report.scanned),
      split: String(report.split),
      created: String(report.shadesCreated),
      skipped: String(report.skipped.length),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    if (missingAuditAction(error)) {
      return { status: 503, jsonBody: { error: "The catalog correction audit migration is not applied yet" } };
    }
    return internalServerError(context, error, "Collection-name repair batch failed", "shades-admin.collection-names");
  }
}

app.http("shades-admin-collection-names-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "shades-admin/collection-names/backfill",
  handler: withCors(withAdmin(backfillCollectionNames)),
});

app.http("shades-admin-retailer-code-names-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "shades-admin/retailer-code-names/backfill",
  handler: withCors(withAdmin(backfillRetailerCodeNames)),
});

app.http("shades-admin-name-duplicates-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "shades-admin/name-duplicates/backfill",
  handler: withCors(withAdmin(backfillNameDuplicates)),
});

app.http("shades-admin-split-brands-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "shades-admin/split-brands/backfill",
  handler: withCors(withAdmin(backfillSplitBrands)),
});
