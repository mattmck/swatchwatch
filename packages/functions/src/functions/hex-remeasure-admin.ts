import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { isCatalogStorageUrl, readBlobFromStorageUrl } from "../lib/blob-storage";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { runHexRemeasureBatch, type HexRemeasureOptions } from "../lib/hex-remeasure";
import { isHexSnapEnabled } from "../lib/hex-snap";
import { withCors } from "../lib/http";
import { extractPaletteCandidates } from "../lib/palette-pick-detection";
import { invalidateCatalogWideCaches } from "../lib/polish-cache";
import { trackEvent } from "../lib/telemetry";

const DEFAULT_BATCH_SIZE = 100;
const MAX_BATCH_SIZE = 300;

export function parseHexRemeasureBody(raw: unknown): HexRemeasureOptions | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const { afterShadeId = 0, limit = DEFAULT_BATCH_SIZE, dryRun = true } = body;
  if (typeof afterShadeId !== "number" || !Number.isInteger(afterShadeId) || afterShadeId < 0) {
    return "afterShadeId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") return "dryRun must be a boolean";
  return { afterShadeId, limit, dryRun };
}

/**
 * POST /api/polishes-admin/hex-remeasure — measure stored detected colors again from the shade's
 * catalog photo (`lib/hex-remeasure.ts`). Admin-only, no AI call, dry run unless the body says
 * `"dryRun": false`; the caller repeats with `nextAfterShadeId` until it is null. Refused while the
 * snap step is off: the model's own answers are then the ones wanted, and this would replace them.
 */
export async function remeasureHexes(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  if (!process.env.AZURE_STORAGE_CONNECTION?.trim()) {
    return { status: 503, jsonBody: { error: "AZURE_STORAGE_CONNECTION is not configured" } };
  }
  if (!isHexSnapEnabled()) {
    return {
      status: 409,
      jsonBody: { error: "Snapping detected colors to the photo is off (HEX_DETECTION_SNAP_ENABLED), so there is nothing to measure again" },
    };
  }
  let rawBody: unknown;
  try {
    const text = await request.text();
    rawBody = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const options = parseHexRemeasureBody(rawBody);
  if (typeof options === "string") return { status: 400, jsonBody: { error: options } };

  try {
    const result = await runHexRemeasureBatch(
      {
        query,
        transaction,
        measure: async (storageUrl) => {
          if (!isCatalogStorageUrl(storageUrl)) {
            throw new Error("not a catalog blob on the configured storage account");
          }
          return extractPaletteCandidates((await readBlobFromStorageUrl(storageUrl)).bytes);
        },
      },
      options
    );
    if (!options.dryRun && result.updated > 0) {
      await invalidateCatalogWideCaches(result.changes.map((change) => change.shadeId));
    }
    trackEvent("hex_remeasure.batch", {
      dryRun: String(options.dryRun),
      scanned: String(result.scanned),
      measured: String(result.measured),
      updated: String(result.updated),
      unreadableImages: String(result.unreadableImages),
    });
    return { status: 200, jsonBody: result };
  } catch (error) {
    return internalServerError(context, error, "Color re-measure batch failed", "polishes-admin.hex-remeasure");
  }
}

app.http("polishes-admin-hex-remeasure", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes-admin/hex-remeasure",
  handler: withCors(withAdmin(async (request, context) => remeasureHexes(request, context))),
});
