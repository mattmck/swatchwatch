import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import sharp from "sharp";
import { detectHexWithAzureOpenAI } from "../lib/ai-color-detection";
import { withAdmin } from "../lib/auth";
import { resolveAzureOpenAiConfig } from "../lib/azure-openai-config";
import { isCatalogStorageUrl, readBlobFromStorageUrl } from "../lib/blob-storage";
import { query, transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { decodeDataUri } from "../lib/detection-image";
import { snapDetectionToImage } from "../lib/hex-snap";
import { sourceOfPhoto } from "../lib/polish-backdrop";
import { runHexRereadBatch, type HexRereadOptions } from "../lib/hex-reread";
import { withCors } from "../lib/http";
import { invalidateCatalogWideCaches } from "../lib/polish-cache";
import { trackEvent } from "../lib/telemetry";

const DEFAULT_BATCH_SIZE = 40;
const MAX_BATCH_SIZE = 100;
/** The model gets a 512 px view (`detail: low`), so a larger upload only costs time. */
const PHOTO_MAX_PX = 768;

export function parseHexRereadBody(raw: unknown): HexRereadOptions | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const { afterShadeId = 0, limit = DEFAULT_BATCH_SIZE, includeConfirmed = false, dryRun = true } = body;
  if (typeof afterShadeId !== "number" || !Number.isInteger(afterShadeId) || afterShadeId < 0) {
    return "afterShadeId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof includeConfirmed !== "boolean") return "includeConfirmed must be a boolean";
  if (typeof dryRun !== "boolean") return "dryRun must be a boolean";
  return { afterShadeId, limit, includeConfirmed, dryRun };
}

async function photoDataUri(storageUrl: string): Promise<string> {
  if (!isCatalogStorageUrl(storageUrl)) {
    throw new Error("not a catalog blob on the configured storage account");
  }
  const { bytes } = await readBlobFromStorageUrl(storageUrl);
  const photo = await sharp(bytes)
    .rotate()
    .resize(PHOTO_MAX_PX, PHOTO_MAX_PX, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 90 })
    .toBuffer();
  return `data:image/jpeg;base64,${photo.toString("base64")}`;
}

/**
 * POST /api/polishes-admin/hex-reread — read stored colors again with the current hex detection
 * model (`lib/hex-reread.ts`). Admin-only. A real run (`"dryRun": false`) makes one paid AI call
 * per shade; a dry run only counts them. Repeat with `nextAfterShadeId` until it is null.
 */
export async function rereadHexes(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const { isValid, deployment } = resolveAzureOpenAiConfig({
    deploymentEnvKeys: ["AZURE_OPENAI_DEPLOYMENT_HEX", "AZURE_OPENAI_DEPLOYMENT"],
  });
  if (!isValid || !deployment) return { status: 503, jsonBody: { error: "Azure OpenAI is not configured" } };
  if (!process.env.AZURE_STORAGE_CONNECTION?.trim()) {
    return { status: 503, jsonBody: { error: "AZURE_STORAGE_CONNECTION is not configured" } };
  }
  let rawBody: unknown;
  try {
    const text = await request.text();
    rawBody = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const options = parseHexRereadBody(rawBody);
  if (typeof options === "string") return { status: 400, jsonBody: { error: options } };

  try {
    const result = await runHexRereadBatch(
      {
        query,
        transaction,
        deployment,
        // Terraform gives the batch deployment imports use the same model.
        sameModel: [process.env.AZURE_OPENAI_DEPLOYMENT_HEX_BATCH?.trim()].filter((name): name is string => Boolean(name)),
        read: async (shade) => {
          const photo = await photoDataUri(shade.storageUrl);
          const read = await detectHexWithAzureOpenAI(photo, { deployment, vendorContext: { shadeName: shade.name } });
          const { detection } = await snapDetectionToImage(read, async () => decodeDataUri(photo), {
            enabled: false,
            source: sourceOfPhoto(shade.storageUrl),
            label: `shade ${shade.shadeId}`,
            onLog: (level, text, data) => (level === "warn" ? context.warn(text, data ?? "") : context.log(text, data ?? "")),
          });
          return detection;
        },
      },
      options
    );
    if (result.updated + (options.dryRun ? 0 : result.cleared) > 0) {
      await invalidateCatalogWideCaches(result.changes.map((change) => change.shadeId));
    }
    trackEvent("hex_reread.batch", {
      dryRun: String(options.dryRun),
      deployment,
      scanned: String(result.scanned),
      read: String(result.read),
      updated: String(result.updated),
      cleared: String(result.cleared),
      failed: String(result.failures.length),
    });
    return { status: 200, jsonBody: result };
  } catch (error) {
    return internalServerError(context, error, "Color re-read batch failed", "polishes-admin.hex-reread");
  }
}

app.http("polishes-admin-hex-reread", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes-admin/hex-reread",
  handler: withCors(withAdmin(async (request, context) => rereadHexes(request, context))),
});
