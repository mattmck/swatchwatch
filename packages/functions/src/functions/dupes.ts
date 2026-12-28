import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  findDupes,
  prepareDupeCandidates,
  prepareDupeShade,
  resolvePolishFinishes,
  summarizeDupes,
  type PolishDupeHint,
  type PolishDupesBatchResponse,
  type PolishDupesResponse,
} from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { trackEvent } from "../lib/telemetry";
import { RequestBodyError, readJsonObject } from "../lib/request-body";
import { loadFinishCatalog, type FinishCatalog } from "../lib/finishes";
import {
  DupesInputError,
  loadOwnedDupeShades,
  loadVisibleDupeTargets,
  parseDupesBatchRequest,
  parseDupesLimit,
  parseShadeId,
} from "../lib/dupes";

/**
 * Dupe finder (issue #265): the caller's owned shades that are likely dupes of a shade.
 *
 * Grading (shared `findDupes`, documented in packages/shared/src/color/dupes.ts): how far apart the
 * display hexes look (`dupeDistance`), then a finish rule (another finish is never HIGH). Only
 * HIGH (a dupe, may stop an add) and MEDIUM (a similar color, said on the page) are returned.
 *
 * Finish families come from the finish catalog (`finish_type.family`, #320) via the cached
 * `loadFinishCatalog()`, falling back to the built-in `DUPE_FINISH_FAMILIES`.
 *
 * Cost: one query for the target(s) and one for the caller's owned shades (plus the finish
 * catalog query when its 5 minute in-process cache is cold); the OKLAB scan is O(N) per target
 * in TypeScript (N = owned shades with a hex, a few thousand at most).
 */

/** Finish catalog for grading; a failed lookup is logged and grades with the built-in families. */
function loadDupeFinishCatalog(context: InvocationContext): Promise<FinishCatalog> {
  return loadFinishCatalog({
    onFallback: (message) => context.warn(`[dupes] finish catalog unavailable, using built-in families: ${message}`),
  });
}

/** GET /api/polishes/{id}/dupes?limit= — dupes of one shade among the caller's owned shades. */
export async function getPolishDupes(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  const shadeId = parseShadeId(request.params.id);
  if (shadeId === null) {
    return { status: 400, jsonBody: { error: "Invalid polish id" } };
  }

  let limit: number;
  try {
    limit = parseDupesLimit(new URL(request.url).searchParams.get("limit"));
  } catch (error) {
    if (error instanceof DupesInputError) {
      return { status: 400, jsonBody: { error: error.message } };
    }
    throw error;
  }

  try {
    const [targets, owned, catalog] = await Promise.all([
      loadVisibleDupeTargets(userId, [shadeId]),
      loadOwnedDupeShades(userId),
      loadDupeFinishCatalog(context),
    ]);
    const targetRow = targets.find((row) => String(row.shadeId) === String(shadeId));
    if (!targetRow) {
      return { status: 404, jsonBody: { error: "Polish not found" } };
    }

    const candidates = prepareDupeCandidates(owned);
    const target = prepareDupeShade(targetRow);
    const targetId = String(shadeId);

    if (!target) {
      const body: PolishDupesResponse = {
        target: {
          shadeId: targetId,
          displayHex: null,
          displayHexSource: "none",
          finishes: resolvePolishFinishes(targetRow),
        },
        dupes: [],
        dupeCount: 0,
        highCount: 0,
        candidateCount: candidates.filter((candidate) => candidate.shadeId !== targetId).length,
      };
      return { status: 200, jsonBody: body };
    }

    const { dupes, candidateCount } = findDupes(target, candidates, { finishFamilies: catalog.families });
    const summary = summarizeDupes(targetId, dupes);
    const body: PolishDupesResponse = {
      target: {
        shadeId: target.shadeId,
        displayHex: target.displayHex,
        displayHexSource: target.displayHexSource,
        finishes: target.finishes,
        ...(target.extraColors ? { extraColors: target.extraColors } : {}),
      },
      dupes: dupes.slice(0, limit),
      dupeCount: summary.dupeCount,
      highCount: summary.highCount,
      candidateCount,
    };

    trackEvent("polish.dupes", {
      userId,
      candidateCount,
      dupeCount: summary.dupeCount,
      highCount: summary.highCount,
    });
    return { status: 200, jsonBody: body };
  } catch (error: unknown) {
    return internalServerError(context, error, "Failed to find dupes", "polishes.dupes");
  }
}

/** POST /api/polishes/dupes — best owned dupe per shade, for list-row hints without N+1 calls. */
export async function batchPolishDupes(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  let body: unknown;
  try {
    body = await readJsonObject(request);
  } catch (error) {
    if (!(error instanceof RequestBodyError)) throw error;
    return { status: error.status, jsonBody: { error: error.message } };
  }

  let shadeIds: number[];
  try {
    shadeIds = parseDupesBatchRequest(body);
  } catch (error) {
    if (error instanceof DupesInputError) {
      return { status: 400, jsonBody: { error: error.message } };
    }
    throw error;
  }

  if (shadeIds.length === 0) {
    const empty: PolishDupesBatchResponse = { results: {}, candidateCount: 0 };
    return { status: 200, jsonBody: empty };
  }

  try {
    const [targets, owned, catalog] = await Promise.all([
      loadVisibleDupeTargets(userId, shadeIds),
      loadOwnedDupeShades(userId),
      loadDupeFinishCatalog(context),
    ]);
    const candidates = prepareDupeCandidates(owned);
    const finishOptions = { finishFamilies: catalog.families };

    const results: Record<string, PolishDupeHint> = {};
    for (const row of targets) {
      const shadeId = String(row.shadeId);
      const target = prepareDupeShade(row);
      results[shadeId] = target
        ? summarizeDupes(shadeId, findDupes(target, candidates, finishOptions).dupes)
        : { shadeId, best: null, dupeCount: 0, highCount: 0 };
    }

    trackEvent("polish.dupes_batch", {
      userId,
      requested: shadeIds.length,
      resolved: targets.length,
      candidateCount: candidates.length,
      withDupes: Object.values(results).filter((hint) => hint.best !== null).length,
    });

    const responseBody: PolishDupesBatchResponse = { results, candidateCount: candidates.length };
    return { status: 200, jsonBody: responseBody };
  } catch (error: unknown) {
    return internalServerError(context, error, "Failed to find dupes", "polishes.dupes-batch");
  }
}

app.http("polishes-dupes", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/{id}/dupes",
  handler: withCors(withAuth(getPolishDupes)),
});

app.http("polishes-dupes-batch", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/dupes",
  handler: withCors(withAuth(batchPolishDupes)),
});
