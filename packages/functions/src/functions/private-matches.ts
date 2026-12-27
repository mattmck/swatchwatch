import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CatalogMatchAnswerResponse, CatalogMatchResponse } from "swatchwatch-shared";
import { withAdmin, withAuth } from "../lib/auth";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidateCatalogWideCaches, invalidatePolishCachesForUser } from "../lib/polish-cache";
import { parseIdText } from "../lib/polish-request";
import {
  CatalogMatchError,
  declineCatalogOffer,
  loadCatalogOffer,
  moveToCatalogShade,
  parseCatalogMatchAnswer,
  parsePrivateMatchBatchBody,
  runPrivateMatchBatch,
} from "../lib/private-matches";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import { trackEvent } from "../lib/telemetry";

const DEADLOCK_ATTEMPTS = 3;

/**
 * Logging a mani locks the inventory row and then the shade; a move locks them the other way round, as
 * the admin merge does. Postgres ends one of the two (40P01) with nothing changed, so the move starts
 * again and takes the new mani along.
 */
export async function retryDeadlocks<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== "40P01" || attempt === DEADLOCK_ATTEMPTS) throw error;
    }
  }
}

/**
 * GET  /api/polishes/{id}/catalog-match: the catalog's polish to offer for a private one of the
 *      caller, or `{ offer: null }`.
 * POST /api/polishes/{id}/catalog-match: the caller's answer (`CatalogMatchAnswerRequest`). "accept"
 *      moves only the caller's own rows to the catalog's polish; "decline" is remembered.
 */
export async function catalogMatch(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const shadeId = parseIdText(request.params.id);
  if (shadeId === null) {
    return { status: 400, jsonBody: { error: "Invalid polish id" } };
  }
  try {
    if (request.method === "GET") {
      const body: CatalogMatchResponse = { offer: await loadCatalogOffer({ query }, userId, shadeId) };
      return { status: 200, jsonBody: body };
    }

    const { answer, catalogShadeId } = parseCatalogMatchAnswer(await readJsonObject(request));
    if (answer === "decline") {
      await declineCatalogOffer({ query }, { userId, shadeId, catalogShadeId });
      await invalidatePolishCachesForUser(userId, [shadeId]);
      trackEvent("private_match.declined", { userId, shadeId, catalogShadeId });
      return { status: 200, jsonBody: { answer, shadeId: String(shadeId) } satisfies CatalogMatchAnswerResponse };
    }

    const { retired } = await retryDeadlocks(() =>
      transaction((client) => moveToCatalogShade(client, { userId, shadeId, catalogShadeId }))
    );
    await invalidatePolishCachesForUser(userId, [shadeId, catalogShadeId]);
    trackEvent("private_match.accepted", { userId, shadeId, catalogShadeId, retired });
    return { status: 200, jsonBody: { answer, shadeId: String(catalogShadeId) } satisfies CatalogMatchAnswerResponse };
  } catch (error) {
    if (error instanceof CatalogMatchError) {
      return { status: error.status, jsonBody: { error: error.message, code: error.code } };
    }
    if (error instanceof RequestBodyError) {
      return { status: error.status, jsonBody: { error: error.message } };
    }
    if ((error as { code?: string } | null)?.code === "23505") {
      // The catalog's polish was added to the list at the same moment; nothing was moved.
      return { status: 409, jsonBody: { error: "Your list changed in the meantime. Try again.", code: "list_changed" } };
    }
    return internalServerError(context, error, "Failed to check the catalog for this polish", "polishes.catalog-match");
  }
}

/**
 * POST /api/shades-admin/private-matches/backfill: merge private shades into the one catalog shade
 * with their brand and name (#536).
 *
 * Admin-only. Dry run unless the body says `"dryRun": false`. Keyset-paginated: `limit` private
 * shades that have a match (default 50, max 200) after `afterShadeId`; repeat with
 * `nextAfterShadeId` until it is null (`scripts/backfill-private-matches.cjs` loops). Rules in
 * `lib/private-matches.ts`.
 */
export async function backfillPrivateMatches(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  let raw: unknown;
  try {
    const text = await request.text();
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const parsed = parsePrivateMatchBatchBody(raw);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const { changedShadeIds, affectedUserIds, ...report } = await runPrivateMatchBatch(
      { query, transaction },
      { ...parsed, adminUserId }
    );
    if (changedShadeIds.length > 0) {
      await invalidateCatalogWideCaches(changedShadeIds);
      await Promise.all(affectedUserIds.map((userId) => invalidatePolishCachesForUser(userId, changedShadeIds)));
    }
    context.log(
      `[private-matches] after=${parsed.afterShadeId} dryRun=${parsed.dryRun} scanned=${report.scanned} merged=${report.merged} skipped=${report.skipped.length}`
    );
    trackEvent("private_matches.batch", {
      dryRun: String(parsed.dryRun),
      scanned: String(report.scanned),
      merged: String(report.merged),
      skipped: String(report.skipped.length),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    return internalServerError(context, error, "Private-match batch failed", "shades-admin.private-matches");
  }
}

app.http("polishes-catalog-match", {
  methods: ["GET", "POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/{id}/catalog-match",
  handler: withCors(withAuth(catalogMatch)),
});

app.http("shades-admin-private-matches-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "shades-admin/private-matches/backfill",
  handler: withCors(withAdmin(backfillPrivateMatches)),
});
