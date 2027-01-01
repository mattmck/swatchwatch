import { createHash, randomUUID } from "node:crypto";
import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { PoolClient } from "pg";
import {
  BOTTLE_SURFACE_FRAME_TYPE,
  CaptureAnswerRequest,
  CaptureAnswerResponse,
  CaptureBrandHintEcho,
  CaptureBrandRef,
  CaptureCheckCandidate,
  CaptureCheckResponse,
  CaptureDismissResponse,
  CaptureFinalizeRequest,
  CaptureFinalizeResponse,
  CaptureFrameRequest,
  CaptureFrameRequestSpec,
  CaptureFrameResponse,
  CaptureQuestion,
  CaptureReadSummary,
  CaptureStartRequest,
  CaptureStartResponse,
  CaptureFrameType,
  CaptureStatus,
  CaptureStatusResponse,
  PolishStatus,
  BOTTLE_SURFACES,
  frameQualityWarningsFromQuality,
  parseBottleSurface,
  resolveDisplayHex,
  type BottleSurface,
  type CaptureSessionOutcome,
  type ExtraColor,
} from "swatchwatch-shared";
import { query, transaction } from "../lib/db";
import { loadFinishCatalog } from "../lib/finishes";
import { withAuth, type AuthResult } from "../lib/auth";
import {
  checkStorageImageUrl,
  deleteBlobFromStorageUrl,
  userMediaContainer,
  validateImageUpload,
} from "../lib/blob-storage";
import { keepPhotoVerdict, reportScanEnded, type EndedCaptureSession } from "../lib/capture-failure";
import {
  assertSessionTakesFrame,
  CaptureSessionFullError,
  CaptureSessionNotFoundError,
  captureOutcomeForStatus,
  isScanSaved,
  isValidUuid,
  lockCaptureSession,
  recordCaptureOutcome,
  type LockedCaptureSession,
} from "../lib/capture-session";
import { captureFrameLimitResponse, reserveCaptureFrameFailOpen } from "../lib/capture-rate-limit";
import { capturePhotoKey, findRepeatedFrame, PhotosBeingRead, withPhotoKey } from "../lib/capture-frame-repeat";
import { inlineCaptureFrameUrl, releaseCaptureFrames, storeCaptureFrameBytes } from "../lib/capture-frame-store";
import { isFeatureEnabled } from "../lib/feature-flags";
import { chooseLabelDeployment, labelDeploymentsFromFrames, sessionLabelDeployment } from "../lib/label-deployment";
import {
  listBrandShadeNames,
  listCatalogBrandNames,
  resolveBrandFromText,
  toBrandHintEcho,
  toBrandRef,
} from "../lib/brand-resolve";
import { decodeDataUri } from "../lib/detection-image";
import { createStageTimer, type StageTimer } from "../lib/capture-timing";
import {
  CAPTURE_LONG_TEXT_FIELD_ERROR,
  CAPTURE_MAX_ANSWER_CHARS,
  CAPTURE_MAX_FRAME_BODY_BYTES,
  CAPTURE_MAX_JSON_BODY_BYTES,
  CAPTURE_MAX_OBJECT_CHARS,
  CAPTURE_MAX_SESSION_FRAMES,
  CaptureBodyTooLargeError,
  clipExtractedText,
  hasLongTextField,
  jsonTooLarge,
  readCaptureJson,
  reencodeCapturePhoto,
} from "../lib/capture-image";
import { measureGlassHex, type GlassHexAudit } from "../lib/glass-color";
import { guideRegionFor, parseGuideRegion, type NormalizedRegion } from "../lib/frame-region";
import {
  STICKER_READ_PROMPT_VERSION,
  mergeLabelExtraction,
  readStickerWithVision,
  shouldVisionRead,
  type StickerReadResult,
} from "../lib/sticker-read";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import { EXTRA_COLORS_JSON_SQL } from "../lib/extra-color";
import { evaluateFeatures, loadFeatureRows } from "../lib/user-features";
import { rememberConfidentMatch } from "../lib/capture-auto-add";
import { assertOwnPlace, OWN_PLACE_SQL } from "../lib/storage-places";
import { readScanPlace, storagePlaceAnswer } from "../lib/storage-places-http";
import { readLearnedBarcode, readSavedRow, recordSaveUndo } from "../lib/capture-undo";
import { POLISH_MAX_QUANTITY } from "../lib/polish-request";
import { trackEvent, trackException } from "../lib/telemetry";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { extractTextFromImage, OcrLine, OcrResult } from "../lib/ocr";
import { parseLabelText, ParsedLabelFields } from "../lib/ocr-parser";
import { loadInventoryOwnership } from "../lib/inventory-relationship";
import { gtinLookupKeys, gtinSpellings, normalizeGtin, rememberUserShadeBarcode } from "../lib/barcodes";
import {
  BarcodeMatchVia,
  CaptureEvidence,
  CaptureFrameEvidenceRow,
  CaptureMatchCandidate,
  FrameExtractionSource,
  ResolverDecision,
  ResolverOutcome,
  collectCaptureEvidence,
  summarizeCaptureRead,
  extractFrameEvidence,
  getStringField,
  toRecord,
} from "../lib/capture-evidence";
import {
  buildBrandShadeQuestion,
  buildCandidateQuestion,
  buildNeedsFrameQuestion,
  serializeQuestionOptions,
} from "../lib/capture-questions";
import {
  hintBrandFromMetadata,
  loadBottleGlobalCandidates,
  loadColorDistances,
  resolveBottle,
  suggestedShadeFromReads,
  sumFrameModelCalls,
  visionConfidenceFromFrames,
} from "../lib/bottle-resolver";
import {
  bottleFlowMetadataPatch,
  decisionForPlan,
  planNextFrame,
  readBottleFlowState,
  readLastNextFrame,
  recordPrompt,
  recordRejected,
  recordSkip,
  type BottleFlowState,
} from "../lib/bottle-flow";

const GUIDANCE_CONFIG = {
  recommendedFrameTypes: ["barcode", "label", "color"],
  maxFrames: 6,
} as const;

// Maximum chars stored in quality_json.ai.ocrRawText to keep jsonb rows bounded
const MAX_CAPTURE_AI_RAW_TEXT_CHARS = 2000;
// Most OCR lines, and characters of one line, kept in quality_json.ai.ocrLines for the same reason.
// A photo with more lines keeps none: the dropped ones could name a second shade, which must ask.
const MAX_CAPTURE_OCR_LINES = 200;
const MAX_CAPTURE_OCR_LINE_CHARS = 200;

interface CaptureSessionRow {
  id: number;
  captureId: string;
  status: CaptureStatus;
  topConfidence: string | number | null;
  acceptedEntityType: "shade" | "sku" | null;
  acceptedEntityId: string | null;
  metadata: Record<string, unknown> | null;
}

interface CaptureQuestionRow {
  id: string;
  key: string;
  prompt: string;
  type: CaptureQuestion["type"];
  options: unknown;
  status: CaptureQuestion["status"];
  createdAt: string;
}

const REMOTE_IMAGE_URL_ERROR =
  "imageBlobUrl must be a base64 data URL or an https URL on the configured storage account";

class CaptureInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaptureInputError";
  }
}

interface PreparedImageInput {
  storageUrl: string;
  checksumSha256: string | null;
  qualityPatch: Record<string, unknown> | null;
  /**
   * Image input safe to forward to AI/OCR services. For base64 data URLs this is
   * the EXIF-stripped payload; for remote URLs it is the trimmed original URL.
   */
  sanitizedImageInput: string;
  /**
   * EXIF-stripped bytes of a data-URL frame, kept so the frame endpoint can store them as a
   * private blob while `BOTTLE_CAPTURE_ENABLED` is on. Null for remote URLs.
   */
  bytes: Buffer | null;
  contentType: string | null;
  extension: string | null;
}

function isValidBase64Payload(value: string): boolean {
  if (value.length === 0 || value.length % 4 !== 0) {
    return false;
  }
  return /^[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function getImageExtension(mimeType: string): string {
  switch (mimeType) {
    case "image/jpeg":
      return "jpg";
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/heic":
      return "heic";
    case "image/heif":
      return "heif";
    case "image/gif":
      return "gif";
    default:
      return "img";
  }
}

function buildImageIngestionPatch(details: {
  source: "remote_url" | "data_url";
  mimeType?: string;
  byteSize?: number;
  checksumSha256?: string;
  host?: string;
  exifStripped?: boolean;
}): Record<string, unknown> {
  return {
    ingestion: {
      source: details.source,
      mimeType: details.mimeType,
      byteSize: details.byteSize,
      checksumSha256: details.checksumSha256,
      host: details.host,
      exifStripped: details.exifStripped,
    },
  };
}

interface FrameAiExtractionResult {
  extracted: Record<string, unknown>;
  ocrRawText?: string;
  /** Bottle-capture bottom and box frames only: the lines the resolver reads as name evidence (#584). */
  ocrLines?: Array<Pick<OcrLine, "text" | "box">>;
  /** OCR ran out of time or failed; the resolver then asks where the lines would have checked the name (#758). */
  ocrFailed?: true;
  ocrConfidence?: number;
  ocrBarcodeCount?: number;
  llmConfidence?: number;
  /** Deployment that parsed the OCR text (stored as `quality_json.ai.llmDeployment`). */
  llmDeployment?: string;
  /** Color frames only: how the lacquer hex was measured (stored as `quality_json.ai.glass`). */
  glass?: GlassHexAudit;
  /** Bottle-capture label frames only: the sticker vision read audit (stored as `quality_json.ai.sticker`). */
  sticker?: StickerReadAudit;
}

/** What the sticker vision read did on one label frame (`quality_json.ai.sticker`). */
interface StickerReadAudit {
  promptVersion: string;
  closedSet: boolean;
  listedCount: number;
  /** Catalog brand names listed for a closed brand read (0 when the brand was known or the list was too long). */
  brandListedCount?: number;
  /** The read's confidence; null when no read ran or it produced nothing. */
  confidence: number | null;
  /** Calls that were sent to the model (0 when the read was not needed, unconfigured or skipped; 2 when the closed pick call ran). */
  modelCalls: number;
  /** Azure OpenAI deployment that answered the read; absent when none did. */
  deployment?: string;
  /** The model's `nameComplete` for the printed name (false = partly hidden). */
  nameComplete?: boolean | null;
  /** Whether the closed-set pick was verified by the printed name; null on an open read. */
  pickVerified?: boolean | null;
  /** Agreement of the printed name with the pick (pg_trgm similarity). */
  pickAgreement?: number | null;
  /** A pick the printed name did not verify (a candidate only). */
  unverifiedPick?: string | null;
  /** Barcode digits the read reported; evidence only when the check digit is valid (`mergeLabelExtraction`). */
  gtin?: string | null;
  /** Where the read located its printed name; `off_bottle` / `off_guide` = dropped (another object). */
  nameLocation?: string;
}

/**
 * Time one photo's OCR and model reads may take together, counted from the start of the request
 * (#670). The web client gives up on an upload after 45 s (`FRAME_UPLOAD_TIMEOUT_MS`, #643), and
 * that clock also covers sending the photo and storing it. A read that runs out yields nothing: the
 * frame is stored and answered, and the planner asks for what is still missing.
 */
export const CAPTURE_READ_BUDGET_MS = 25_000;

/** What a label frame's vision read needs to know; present only when the bottle-capture flag is on and the frame is a data URL. */
interface StickerReadContext {
  userId: number;
  surface: BottleSurface | null;
  /** The catalog brand the session is known to be about, or null when none is. */
  brand: { brandId: number; name: string } | null;
  /** The outline the client sent (`quality.guideRegion`); null without one (no default is assumed). */
  guideRegion: NormalizedRegion | null;
}

/**
 * The catalog brand a session is known to be about: the resolved hint (`metadata.bottle.brand`,
 * set at start), else the brand read from an earlier frame resolved against the catalog. Null
 * when neither resolves; a failed lookup is treated as unknown.
 */
async function resolveSessionBrand(
  metadata: Record<string, unknown> | null,
  evidence: CaptureEvidence,
  userId: number
): Promise<StickerReadContext["brand"]> {
  const hinted = toRecord(toRecord(metadata?.bottle).brand);
  const hintedId = Number(hinted.brandId);
  if (typeof hinted.brandId === "string" && Number.isSafeInteger(hintedId) && hintedId > 0) {
    return { brandId: hintedId, name: getStringField(hinted, "name") ?? "" };
  }
  if (evidence.brandSource !== "read" || !evidence.brand) return null;
  try {
    const resolved = await resolveBrandFromText(evidence.brand, userId);
    return resolved ? { brandId: resolved.brandId, name: resolved.name } : null;
  } catch (error) {
    console.warn(`[capture] Brand lookup for the sticker read failed: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

/**
 * A known brand makes the sticker read a closed question about the name, which the front never
 * answers. Such a read does not depend on what OCR found, so it need not wait for it.
 */
function asksForName(sticker: StickerReadContext): boolean {
  return sticker.brand !== null && sticker.surface !== "front";
}

/**
 * A model call that failed while the photo's text was still read: the person sees an unread label, so
 * without this event an outage looks like bad photos. A read cut short by the time budget reports
 * `capture.read_timed_out` instead.
 */
function reportReadFailure(read: "parse" | "sticker", signal: AbortSignal | undefined): void {
  if (!signal?.aborted) trackEvent("capture.read_failed", { frameType: "label", read });
}

/**
 * Closed-set vision read of the sticker, when needed (known brand, or unusable OCR). A brand
 * with more shades than the prompt list holds is read open: a partial list would force wrong
 * picks. The front is read for its brand only, so it is read (open) only when OCR is unusable.
 * Without a known brand the catalog's brand names are listed so the brand comes back in its
 * catalog spelling (`brandListed`). Never throws.
 */
async function runStickerRead(
  imageInput: string,
  ocrResult: OcrResult | null,
  sticker: StickerReadContext,
  labelDeployment: string | null,
  signal?: AbortSignal
): Promise<{ vision: StickerReadResult | null; audit: StickerReadAudit }> {
  const audit: StickerReadAudit = {
    promptVersion: STICKER_READ_PROMPT_VERSION,
    closedSet: false,
    listedCount: 0,
    confidence: null,
    modelCalls: 0,
  };
  const nameQuestion = asksForName(sticker);
  if (!shouldVisionRead({ brandKnown: nameQuestion, ocr: ocrResult })) {
    return { vision: null, audit };
  }

  let shadeNames: string[] = [];
  if (sticker.brand && nameQuestion) {
    try {
      const listed = await listBrandShadeNames(sticker.brand.brandId, sticker.userId);
      if (!listed.truncated) shadeNames = listed.names;
    } catch (error) {
      console.warn(`[capture] Brand shade list for the sticker read failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  let brandNames: string[] = [];
  if (!sticker.brand) {
    try {
      const listed = await listCatalogBrandNames();
      if (!listed.truncated) brandNames = listed.names;
    } catch (error) {
      console.warn(`[capture] Catalog brand list for the sticker read failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const vision = await readStickerWithVision(
    {
      imageDataUri: imageInput,
      surface: sticker.surface,
      brandName: sticker.brand?.name || null,
      shadeNames,
      brandNames,
      guideRegion: sticker.guideRegion,
    },
    {
      deployment: labelDeployment,
      signal,
      onLog: (level, message) => console.warn(`[capture] sticker read (${level}): ${message}`),
      onModelCall: () => {
        audit.modelCalls += 1;
      },
      onFailure: () => reportReadFailure("sticker", signal),
    }
  );
  audit.closedSet = vision?.closedSet ?? shadeNames.length > 0;
  audit.listedCount = audit.closedSet ? shadeNames.length : 0;
  audit.brandListedCount = brandNames.length;
  audit.confidence = vision?.confidence ?? null;
  if (vision) {
    if (vision.deployment) audit.deployment = vision.deployment;
    audit.nameComplete = vision.nameComplete;
    audit.pickVerified = vision.pickVerified;
    audit.pickAgreement = vision.pickAgreement;
    audit.nameLocation = vision.nameLocation;
    if (vision.unverifiedPick) audit.unverifiedPick = vision.unverifiedPick;
  }
  if (vision?.gtin) audit.gtin = vision.gtin;
  return { vision, audit };
}

/** The audit stored when a color frame yields no hex. */
function glassMissAudit(reason: "no_candidates" | "remote_url"): GlassHexAudit {
  return { candidates: [], choice: null, modelCalls: 0, reason };
}

/**
 * Bottle capture: measure the lacquer hex from a color (glass) frame, on the outline the client
 * showed (`quality.guideRegion`, else the default glass outline). Only a data-URL frame is
 * measured; `extracted` stays empty when nothing could be, so no hex evidence is claimed.
 */
async function runGlassExtraction(
  imageInput: string,
  region: NormalizedRegion,
  signal?: AbortSignal
): Promise<FrameAiExtractionResult> {
  const bytes = decodeDataUri(imageInput);
  const glass = bytes ? await measureGlassHex(bytes, { region, signal }) : null;
  if (!glass) {
    return { extracted: {}, glass: glassMissAudit(bytes ? "no_candidates" : "remote_url") };
  }
  return {
    extracted: {
      hex: glass.hex,
      hexConfidence: glass.confidence,
      hexMethod: glass.method,
      hexPromptVersion: glass.promptVersion,
      source: "glass",
    },
    glass: glass.audit,
  };
}

/**
 * Run AI extraction pipeline on a capture frame image:
 * 1. OCR via Azure Document Intelligence (extracts text + barcodes)
 * 2. LLM structured parsing of OCR text (extracts brand, shade, finish, etc.)
 * 3. Barcode GTIN extraction from OCR barcodes
 *
 * `labelDeployment` (an admin's evaluation session, #625) replaces the configured deployment in
 * both label reads: the OCR text parse and the sticker vision read. `signal` is the frame's time
 * budget (`CAPTURE_READ_BUDGET_MS`), shared by every read.
 *
 * The sticker read runs beside OCR and the parse (#671): it never uses the parse, and it waits for
 * OCR only when OCR decides whether to read at all (`asksForName` false).
 *
 * Returns extracted fields for quality_json.extracted, or null if no AI services are configured.
 */
async function runFrameAiExtraction(
  imageInput: string,
  frameType: string,
  hints?: { brand?: string; shadeName?: string; finish?: string },
  sticker?: StickerReadContext,
  quality?: Record<string, unknown>,
  labelDeployment: string | null = null,
  signal?: AbortSignal,
  timer: StageTimer = createStageTimer()
): Promise<FrameAiExtractionResult | null> {
  if (frameType === "color") {
    return isFeatureEnabled("bottleCapture")
      ? timer.time("glass", () => runGlassExtraction(imageInput, guideRegionFor("glass", quality), signal))
      : null;
  }
  if (frameType !== "label" && frameType !== "barcode") {
    return null;
  }

  let ocrFailed = false;
  const ocr = timer.time("ocr", async (): Promise<OcrResult | null> => {
    try {
      return await extractTextFromImage(imageInput, { signal, onFailure: () => (ocrFailed = true) });
    } catch (error) {
      ocrFailed = true;
      console.warn(
        `[capture] OCR extraction failed: ${error instanceof Error ? error.message : String(error)}`
      );
      return null;
    }
  });

  // Run LLM parsing on label frames
  const readText = async () => {
    const ocrResult = await ocr;
    let llmResult: ParsedLabelFields | null = null;
    if (frameType === "label" && ocrResult && ocrResult.rawText.trim().length > 0) {
      try {
        llmResult = await timer.time("parse", () =>
          parseLabelText(ocrResult.rawText, hints, {
            deployment: labelDeployment,
            signal,
            onFailure: () => reportReadFailure("parse", signal),
          })
        );
      } catch (error) {
        reportReadFailure("parse", signal);
        console.warn(
          `[capture] LLM label parsing failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
    return { ocrResult, llmResult };
  };

  // Bottle capture: read the sticker with vision when the brand is known or OCR is unusable.
  const readSticker = async () => {
    if (!sticker || frameType !== "label") return null;
    const ocrResult = asksForName(sticker) ? null : await ocr;
    return timer.time("sticker", () =>
      runStickerRead(imageInput, ocrResult, sticker, labelDeployment, signal)
    );
  };

  const [{ ocrResult, llmResult }, stickerRead] = await Promise.all([readText(), readSticker()]);

  // Without OCR a bottle-capture label frame can still be read by vision.
  if (!ocrResult && !sticker) {
    return null;
  }

  const extracted: Record<string, unknown> = {};

  // Extract GTIN from barcodes, preferring EAN/UPC types over other kinds.
  const getBarcodeKindPreference = (kind: string | null | undefined): number => {
    const normalizedKind = kind?.toUpperCase();

    if (normalizedKind === "EAN_13" || normalizedKind === "EAN13") {
      return 0;
    }

    if (
      normalizedKind === "UPC_A" ||
      normalizedKind === "UPCA" ||
      normalizedKind === "UPC_E" ||
      normalizedKind === "UPCE"
    ) {
      return 1;
    }

    if (normalizedKind === "EAN_8" || normalizedKind === "EAN8") {
      return 2;
    }

    return 3;
  };

  const gtin = (ocrResult?.barcodes ?? [])
    .filter((b) => b.confidence >= 0.5)
    .sort((a, b) => {
      const kindPreferenceDifference =
        getBarcodeKindPreference(a.kind) - getBarcodeKindPreference(b.kind);

      if (kindPreferenceDifference !== 0) {
        return kindPreferenceDifference;
      }

      return b.confidence - a.confidence;
    })
    .map((b) => b.value)
    .find((v) => v.length >= 8);

  if (gtin) {
    extracted.gtin = gtin;
  }

  let labelFields: Record<string, unknown> = {};
  if (llmResult) {
    if (llmResult.brand) labelFields.brand = llmResult.brand;
    if (llmResult.shadeName) labelFields.shadeName = llmResult.shadeName;
    if (llmResult.finish) labelFields.finish = llmResult.finish;
    if (llmResult.collection) labelFields.collection = llmResult.collection;
    if (llmResult.gtin) labelFields.gtin = llmResult.gtin;
    if (llmResult.sizeMl) labelFields.sizeMl = llmResult.sizeMl;
  }

  // Merge the sticker read with the OCR fields (the more confident read wins each field).
  const stickerAudit: StickerReadAudit | undefined = stickerRead?.audit;
  if (stickerRead) {
    labelFields = mergeLabelExtraction(
      llmResult ? { fields: labelFields, confidence: llmResult.confidence } : null,
      stickerRead.vision
    ).extracted;
  }

  // A decoded barcode GTIN outranks any GTIN read from the label text.
  Object.assign(extracted, clipExtractedText({ ...labelFields, ...(extracted.gtin ? { gtin: extracted.gtin } : {}) }));

  if (Object.keys(extracted).length === 0 && !stickerAudit) {
    // A parse that answered but found nothing is recorded (which deployment read it, #625) without
    // the OCR text and lines: the resolver reads the lines as name evidence.
    return llmResult
      ? { extracted, llmConfidence: llmResult.confidence, llmDeployment: llmResult.deployment }
      : null;
  }

  // Not the sticker context's surface: a remote-URL frame has OCR but no sticker read.
  const surface = parseBottleSurface(quality?.surface);
  return {
    extracted,
    ocrRawText: ocrResult?.rawText,
    ...(ocrResult && frameType === "label" && (surface === "bottom" || surface === "box") && isFeatureEnabled("bottleCapture")
      ? { ocrLines: toStoredOcrLines(ocrResult.lines) }
      : {}),
    ...(ocrFailed ? { ocrFailed: true as const } : {}),
    ocrConfidence: ocrResult?.confidence,
    ocrBarcodeCount: ocrResult?.barcodes.length,
    llmConfidence: llmResult?.confidence,
    llmDeployment: llmResult?.deployment,
    ...(stickerAudit ? { sticker: stickerAudit } : {}),
  };
}

/** The OCR lines worth storing: text, and the box rounded to three decimals. */
function toStoredOcrLines(lines: readonly OcrLine[]): Array<Pick<OcrLine, "text" | "box">> {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  if (lines.length > MAX_CAPTURE_OCR_LINES) return [];
  return lines.map(({ text, box }) => ({
    // A long line is cut and a blank one kept as "", never left out: the lines around it would
    // become adjacent and could be joined into a name.
    text: text.trim().slice(0, MAX_CAPTURE_OCR_LINE_CHARS),
    ...(box ? { box: [round(box[0]), round(box[1]), round(box[2]), round(box[3])] as const } : {}),
  }));
}

async function normalizeCaptureImageInput(
  imageBlobUrl: string,
  captureId: string
): Promise<PreparedImageInput> {
  if (typeof imageBlobUrl !== "string") {
    throw new CaptureInputError(REMOTE_IMAGE_URL_ERROR);
  }
  const trimmed = imageBlobUrl.trim();

  if (trimmed.startsWith("blob:")) {
    throw new CaptureInputError(
      "blob: image URLs are browser-local only. Send a base64 data URL instead."
    );
  }

  if (trimmed.startsWith("data:")) {
    const commaIndex = trimmed.indexOf(",");
    if (commaIndex <= 5) {
      throw new CaptureInputError("Invalid image data URL format");
    }

    const meta = trimmed.slice(5, commaIndex);
    const payload = trimmed.slice(commaIndex + 1).replace(/\s/g, "");
    const metaParts = meta.split(";").filter(Boolean);
    const mimeType = (metaParts[0] || "").toLowerCase();
    const isBase64 = metaParts.includes("base64");

    if (!mimeType.startsWith("image/")) {
      throw new CaptureInputError("Data URL must include an image MIME type");
    }
    if (!isBase64) {
      throw new CaptureInputError("Data URL images must be base64 encoded");
    }
    if (!isValidBase64Payload(payload)) {
      throw new CaptureInputError("Data URL image payload must be valid base64");
    }

    const bytes = Buffer.from(payload, "base64");
    let normalizedMimeType: string;
    try {
      normalizedMimeType = validateImageUpload(mimeType, bytes.length);
    } catch (error) {
      throw new CaptureInputError(error instanceof Error ? error.message : "Invalid capture frame image");
    }

    // Strip EXIF (and any other) metadata before the bytes are checksummed,
    // referenced, or forwarded to third-party AI/OCR services. A photo that cannot be
    // decoded is refused (#672).
    const cleanBytes = await reencodeCapturePhoto(bytes);
    if (!cleanBytes) {
      throw new CaptureInputError("That photo could not be read. Take it again, or send it as a JPEG.");
    }
    try {
      validateImageUpload(normalizedMimeType, cleanBytes.length);
    } catch (error) {
      throw new CaptureInputError(error instanceof Error ? error.message : "Invalid capture frame image");
    }

    const checksumSha256 = createHash("sha256").update(cleanBytes).digest("hex");
    const extension = getImageExtension(normalizedMimeType);
    const storageUrl = inlineCaptureFrameUrl(captureId, checksumSha256, extension);
    const sanitizedImageInput = `data:${normalizedMimeType};base64,${cleanBytes.toString("base64")}`;

    return {
      storageUrl,
      checksumSha256,
      sanitizedImageInput,
      bytes: cleanBytes,
      contentType: normalizedMimeType,
      extension,
      qualityPatch: buildImageIngestionPatch({
        source: "data_url",
        mimeType: normalizedMimeType,
        byteSize: cleanBytes.length,
        checksumSha256,
        exifStripped: true,
      }),
    };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    throw new CaptureInputError(REMOTE_IMAGE_URL_ERROR);
  }

  // Remote URLs are forwarded to Azure Document Intelligence / OpenAI vision and persisted, so
  // only plain https blob URLs on our own storage account/container are accepted.
  if (checkStorageImageUrl(trimmed) !== null) {
    throw new CaptureInputError(REMOTE_IMAGE_URL_ERROR);
  }

  return {
    storageUrl: trimmed,
    checksumSha256: null,
    sanitizedImageInput: trimmed,
    bytes: null,
    contentType: null,
    extension: null,
    qualityPatch: buildImageIngestionPatch({
      source: "remote_url",
      host: parsedUrl.host,
    }),
  };
}

/**
 * A client-sent frame `quality` without the keys only the server writes: `ai` and
 * `extracted.shadeNameListed` / `shadeNamePick` / `shadeNameComplete` / `brandConfidence` / `source` (`source: "glass"` marks
 * server-measured lacquer evidence, `"request_quality"` client evidence the server stored). The
 * client's evidence fields (`extracted.brand`, `shadeName`, `gtin`, `finish`, …) stay.
 */
function stripServerOwnedQuality(
  quality: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!quality || typeof quality !== "object" || Array.isArray(quality)) return quality;
  const { ai: _ai, ...rest } = quality;
  if ("extracted" in rest) {
    const {
      shadeNameListed: _listed,
      shadeNamePick: _pick,
      shadeNameComplete: _complete,
      brandConfidence: _brandConfidence,
      source: _source,
      ...extracted
    } = toRecord(rest.extracted);
    rest.extracted = extracted;
  }
  return rest;
}

function mergeQualityJson(
  baseQuality: Record<string, unknown> | undefined,
  patch: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!baseQuality && !patch) {
    return null;
  }

  return {
    ...(baseQuality ?? {}),
    ...(patch ?? {}),
  };
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function buildIngestMetadataPatch(
  metadata: Record<string, unknown> | null,
  frameType: CaptureFrameRequest["frameType"],
  hasExtractedEvidence: boolean,
  extractionSource: FrameExtractionSource
): Record<string, unknown> {
  const pipeline = toRecord(toRecord(metadata).pipeline);
  const ingest = toRecord(pipeline.ingest);
  const frameTypeCounts = toRecord(ingest.frameTypeCounts);
  const nowIso = new Date().toISOString();

  const previousFrames = toNumber(ingest.framesReceived) ?? 0;
  const previousTypeCount = toNumber(frameTypeCounts[frameType]) ?? 0;

  return {
    pipeline: {
      ...pipeline,
      status: "ready_for_finalize",
      ingest: {
        ...ingest,
        status: "frames_received",
        firstFrameAt: typeof ingest.firstFrameAt === "string" ? ingest.firstFrameAt : nowIso,
        lastFrameAt: nowIso,
        lastFrameType: frameType,
        framesReceived: previousFrames + 1,
        frameTypeCounts: {
          ...frameTypeCounts,
          [frameType]: previousTypeCount + 1,
        },
        lastFrameHasExtractedEvidence: hasExtractedEvidence,
        lastExtractionSource: extractionSource,
      },
    },
  };
}

function buildFinalizePipelinePatch(
  metadata: Record<string, unknown> | null,
  outcomeStatus: ResolverOutcome["status"],
  runId: string,
  startedAt: string
): Record<string, unknown> {
  const pipeline = toRecord(toRecord(metadata).pipeline);
  const finalize = toRecord(pipeline.finalize);
  const previousAttempt = toNumber(finalize.attempt) ?? 0;

  return {
    pipeline: {
      ...pipeline,
      status: outcomeStatus,
      finalize: {
        attempt: previousAttempt + 1,
        runId,
        startedAt,
        completedAt: new Date().toISOString(),
        outcome: outcomeStatus,
      },
    },
  };
}

function withFinalizeAuditPatch(
  metadata: Record<string, unknown> | null,
  basePatch: Record<string, unknown>,
  outcomeStatus: ResolverOutcome["status"],
  runId: string,
  startedAt: string
): Record<string, unknown> {
  const resolver = toRecord(basePatch.resolver);
  const pipelinePatch = buildFinalizePipelinePatch(metadata, outcomeStatus, runId, startedAt);

  return {
    ...basePatch,
    resolver: {
      ...resolver,
      status: outcomeStatus,
      runId,
      finalizedAt: new Date().toISOString(),
    },
    pipeline: pipelinePatch.pipeline,
  };
}

function buildStartCaptureMetadata(
  metadata: Record<string, unknown> | undefined
): Record<string, unknown> {
  const baseMetadata = toRecord(metadata);
  const pipeline = toRecord(baseMetadata.pipeline);
  const ingest = toRecord(pipeline.ingest);
  const nowIso = new Date().toISOString();

  return {
    ...baseMetadata,
    pipeline: {
      ...pipeline,
      status: typeof pipeline.status === "string" ? pipeline.status : "awaiting_frames",
      ingest: {
        ...ingest,
        status: typeof ingest.status === "string" ? ingest.status : "awaiting_frames",
        createdAt: typeof ingest.createdAt === "string" ? ingest.createdAt : nowIso,
        // Counted by the server only: the failure report takes it for photos received (#537).
        framesReceived: 0,
        frameTypeCounts: toRecord(ingest.frameTypeCounts),
      },
    },
  };
}

function parseNumeric(value: string | number | null | undefined): number | undefined {
  if (value === null || value === undefined) return undefined;
  const parsed = typeof value === "number" ? value : parseFloat(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toCaptureQuestion(row: CaptureQuestionRow | undefined): CaptureQuestion | undefined {
  if (!row) return undefined;

  return {
    id: row.id,
    key: row.key,
    prompt: row.prompt,
    type: row.type,
    options: Array.isArray(row.options) ? row.options.filter((v): v is string => typeof v === "string") : undefined,
    status: row.status,
    createdAt: row.createdAt,
  };
}

async function getCaptureFrameEvidence(sessionId: number): Promise<CaptureFrameEvidenceRow[]> {
  const result = await query<CaptureFrameEvidenceRow>(
    `SELECT
       capture_frame_id::text AS "frameId",
       frame_type   AS "frameType",
       quality_json AS quality
     FROM capture_frame
     WHERE capture_session_id = $1
     ORDER BY created_at DESC
     LIMIT $2`,
    [sessionId, CAPTURE_MAX_SESSION_FRAMES]
  );

  return result.rows;
}

function extractSelectedEntityId(answer: unknown): number | null {
  if (typeof answer === "number" && Number.isInteger(answer) && answer > 0) {
    return answer;
  }

  if (typeof answer === "string") {
    const trimmed = answer.trim();
    const parsedPrefixed = parseInt(trimmed.split(":")[0], 10);
    if (Number.isInteger(parsedPrefixed) && parsedPrefixed > 0) {
      return parsedPrefixed;
    }
    const parsed = parseInt(trimmed, 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  if (typeof answer === "object" && answer !== null) {
    const shadeId = (answer as Record<string, unknown>).shadeId;
    if (typeof shadeId === "number" && Number.isInteger(shadeId) && shadeId > 0) {
      return shadeId;
    }
    if (typeof shadeId === "string") {
      const parsed = parseInt(shadeId, 10);
      if (Number.isInteger(parsed) && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

/** Whether `shadeId` is one of the shades a `candidate_select` question listed (`"<id>: <name>"` options). */
function isOfferedShade(options: unknown, shadeId: number): boolean {
  return Array.isArray(options) && options.some((option) => extractSelectedEntityId(option) === shadeId);
}

function normalizeBrandShadeAnswer(answer: unknown): Record<string, unknown> {
  if (typeof answer === "object" && answer !== null) {
    const record = answer as Record<string, unknown>;
    return {
      brand: getStringField(record, "brand"),
      shadeName: getStringField(record, "shadeName", "name"),
      finish: getStringField(record, "finish"),
      raw: record.raw ?? answer,
    };
  }

  if (typeof answer === "string") {
    const raw = answer.trim();
    const split = raw
      .split(/\s+(?:-|—)\s+|\s*\|\s*|\s*,\s*/)
      .filter(Boolean);

    if (split.length >= 2) {
      return {
        brand: split[0],
        shadeName: split.slice(1).join(" "),
        raw,
      };
    }

    return {
      shadeName: raw || undefined,
      raw,
    };
  }

  return { raw: answer };
}

function normalizeAnswerForQuestion(questionKey: string, answer: unknown): unknown {
  if (questionKey === "brand_shade") {
    return normalizeBrandShadeAnswer(answer);
  }
  return answer;
}

/**
 * Barcode lookup for the capture resolver (#21, #325), first hit wins:
 * 1. catalog `barcode` rows (written by ingestion and the admin backfill) by canonical key, so a
 *    UPC-A scan finds the EAN-13 form a vendor published; the raw string is also tried for rows
 *    stored before normalization. Shades the caller cannot see are skipped, and so is a code an
 *    admin retired (#1023).
 * 2. the caller's own learned barcodes (`user_shade_barcode`, scoped by user_id), following an
 *    admin merge to the surviving shade.
 * 3. fallback until the backfill has run everywhere: connector products whose raw GTIN equals
 *    any spelling of the code, through `shade_source_product`, active shades only. Only a GTIN
 *    that leads to exactly one shade matches; several shades fall through to label matching. Never a
 *    retired code: the product still carries the mapping the admin took out of service.
 * Every hit is exact, so confidence is 1 (as before).
 */
async function resolveByBarcode(
  gtin: string,
  format: string | undefined,
  userId: number
): Promise<{ candidate: CaptureMatchCandidate; via: BarcodeMatchVia } | null> {
  const keys = gtinLookupKeys(gtin, format);
  const scanned = normalizeGtin(gtin, format);
  if (scanned && !scanned.checkDigitValid) {
    // Looked up anyway: the bottle may still be known under its (mis)printed code.
    trackEvent("capture.barcode_bad_check_digit", { gtin: scanned.gtin, source: "resolver" });
  }
  const raw = gtin.trim();
  const catalogKeys = Array.from(new Set([...keys, raw])).filter(Boolean);

  const catalog = await query<{
    skuId: string;
    shadeId: string | null;
    brand: string | null;
    productName: string | null;
    shadeName: string | null;
  }>(
    `SELECT
       s.sku_id::text              AS "skuId",
       s.shade_id::text            AS "shadeId",
       b.name_canonical            AS brand,
       s.product_name              AS "productName",
       sh.shade_name_canonical     AS "shadeName"
     FROM barcode bc
     JOIN sku s ON bc.sku_id = s.sku_id
     LEFT JOIN brand b ON s.brand_id = b.brand_id
     LEFT JOIN shade sh ON s.shade_id = sh.shade_id
     WHERE bc.gtin = ANY($1::text[])
       AND bc.retired_at IS NULL
       AND (
         sh.shade_id IS NULL
         OR (sh.merged_into_shade_id IS NULL AND (sh.status <> 'user_submitted' OR sh.created_by_user_id = $2))
       )
     ORDER BY array_position($1::text[], bc.gtin)
     LIMIT 1`,
    [catalogKeys, userId]
  );
  const row = catalog.rows[0];
  if (row) {
    const display = [row.brand, row.productName || row.shadeName || `SKU ${row.skuId}`]
      .filter(Boolean)
      .join(" — ");
    return {
      via: "catalog",
      candidate: {
        entityType: "sku",
        entityId: parseInt(row.skuId, 10),
        shadeId: row.shadeId ? parseInt(row.shadeId, 10) : null,
        display,
        confidence: 1,
      },
    };
  }

  if (keys.length === 0) return null;

  const learned = await query<{ shadeId: string; brand: string; shadeName: string }>(
    `SELECT sh.shade_id::text AS "shadeId", b.name_canonical AS brand, sh.shade_name_canonical AS "shadeName"
     FROM user_shade_barcode ub
     JOIN shade src ON src.shade_id = ub.shade_id
     JOIN shade sh ON sh.shade_id = COALESCE(src.merged_into_shade_id, src.shade_id)
     JOIN brand b ON b.brand_id = sh.brand_id
     WHERE ub.gtin = ANY($1::text[])
       AND ub.user_id = $2
       AND (
         sh.status <> 'user_submitted'
         OR sh.created_by_user_id = $2
         OR EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = sh.shade_id AND ui.user_id = $2)
       )
     ORDER BY ub.updated_at DESC
     LIMIT 1`,
    [keys, userId]
  );
  const learnedRow = learned.rows[0];
  if (learnedRow) {
    const shadeId = parseInt(learnedRow.shadeId, 10);
    return {
      via: "user",
      candidate: {
        entityType: "shade",
        entityId: shadeId,
        shadeId,
        display: `${learnedRow.brand} — ${learnedRow.shadeName}`,
        confidence: 1,
      },
    };
  }

  const spellings = Array.from(new Set(keys.flatMap((key) => gtinSpellings(key))));
  const products = await query<{ shadeId: string; brand: string; shadeName: string }>(
    `SELECT DISTINCT sh.shade_id::text AS "shadeId", b.name_canonical AS brand, sh.shade_name_canonical AS "shadeName"
     FROM external_product ep
     JOIN shade_source_product ssp ON ssp.external_product_id = ep.external_product_id
     JOIN shade sh ON sh.shade_id = ssp.shade_id
     JOIN brand b ON b.brand_id = sh.brand_id
     WHERE ep.gtin IS NOT NULL
       AND regexp_replace(ep.gtin, '[[:space:]-]', '', 'g') = ANY($1::text[])
       AND sh.status = 'active'
       AND sh.merged_into_shade_id IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM barcode bc WHERE bc.gtin = ANY($2::text[]) AND bc.retired_at IS NOT NULL
       )
     LIMIT 2`,
    [spellings, catalogKeys]
  );
  if (products.rows.length !== 1) return null;
  const product = products.rows[0];
  const shadeId = parseInt(product.shadeId, 10);
  return {
    via: "external_product",
    candidate: {
      entityType: "shade",
      entityId: shadeId,
      shadeId,
      display: `${product.brand} — ${product.shadeName}`,
      confidence: 1,
    },
  };
}

/** The shade a match is about; null for a SKU without one. */
async function shadeOfEntity(client: PoolClient, entityType: "shade" | "sku", entityId: number): Promise<number | null> {
  if (entityType === "shade") return entityId;
  const { rows } = await client.query<{ shadeId: number | string | null }>(
    `SELECT shade_id AS "shadeId" FROM sku WHERE sku_id = $1`,
    [entityId]
  );
  const shadeId = Number(rows[0]?.shadeId ?? NaN);
  return Number.isSafeInteger(shadeId) ? shadeId : null;
}

/**
 * Teach the caller's next scan (#21): when a session that scanned a valid GTIN ends up matched
 * by something other than that barcode (label photo, picked candidate, typed name), remember the
 * GTIN on the matched shade in `user_shade_barcode`, private to the caller. Never touches the
 * shared catalog. Runs inside the caller's transaction.
 */
async function rememberScannedBarcode(
  client: PoolClient,
  userId: number,
  sessionId: number,
  evidence: CaptureEvidence,
  entityType: "shade" | "sku",
  entityId: number,
  barcodeVia: BarcodeMatchVia | undefined
): Promise<void> {
  if (barcodeVia || !evidence.gtin) return;
  const normalized = normalizeGtin(evidence.gtin, evidence.gtinFormat);
  if (!normalized) return;
  const shadeId = await shadeOfEntity(client, entityType, entityId);
  if (shadeId === null) return;
  await rememberUserShadeBarcode(client, { userId, shadeId, gtin: normalized, captureSessionId: sessionId });
}

async function resolveShadeCandidates(evidence: CaptureEvidence): Promise<CaptureMatchCandidate[]> {
  if (!evidence.shadeName) {
    return [];
  }

  if (evidence.brand) {
    const result = await query<{
      shadeId: string;
      brand: string;
      shadeName: string;
      score: number;
    }>(
      `SELECT
         s.shade_id::text AS "shadeId",
         b.name_canonical AS brand,
         s.shade_name_canonical AS "shadeName",
         similarity(s.shade_name_canonical, $2) AS score
       FROM shade s
       JOIN brand b ON s.brand_id = b.brand_id
       WHERE s.status = 'active'
         AND b.name_canonical ILIKE $1
         AND (
           s.shade_name_canonical % $2
           OR similarity(s.shade_name_canonical, $2) >= 0.20
         )
       ORDER BY score DESC
       LIMIT 5`,
      [evidence.brand, evidence.shadeName]
    );

    return result.rows.map((row) => ({
      entityType: "shade",
      entityId: parseInt(row.shadeId, 10),
      shadeId: parseInt(row.shadeId, 10),
      display: `${row.brand} — ${row.shadeName}`,
      confidence: Math.max(0, Math.min(1, row.score)),
    }));
  }

  const result = await query<{
    shadeId: string;
    brand: string;
    shadeName: string;
    score: number;
  }>(
    `SELECT
       s.shade_id::text AS "shadeId",
       b.name_canonical AS brand,
       s.shade_name_canonical AS "shadeName",
       GREATEST(
         similarity(s.shade_name_canonical, $1),
         similarity(b.name_canonical, $1)
       ) AS score
     FROM shade s
     JOIN brand b ON s.brand_id = b.brand_id
     WHERE s.status = 'active'
       AND (
         s.shade_name_canonical % $1
         OR b.name_canonical % $1
         OR similarity(s.shade_name_canonical, $1) >= 0.20
       )
     ORDER BY score DESC
     LIMIT 5`,
    [evidence.shadeName]
  );

  return result.rows.map((row) => ({
    entityType: "shade",
    entityId: parseInt(row.shadeId, 10),
    shadeId: parseInt(row.shadeId, 10),
    display: `${row.brand} — ${row.shadeName}`,
    confidence: Math.max(0, Math.min(1, row.score)),
  }));
}

/** A resolver outcome plus what `capture.resolved` reports about the session it ran on. */
type SessionResolution = ResolverOutcome & { frameCount: number; brandLocked: boolean; modelCalls: number };

/** What the brand-first resolver needs from the session (present only while `BOTTLE_CAPTURE_ENABLED` is on). */
interface BottleResolverInput {
  hintBrand: CaptureBrandRef | null;
  frames: CaptureFrameEvidenceRow[];
  modelCalls: number;
}

async function resolveCaptureSession(session: CaptureSessionRow, userId: number): Promise<SessionResolution> {
  const frames = await getCaptureFrameEvidence(session.id);
  const evidence = collectCaptureEvidence(session.metadata, frames);
  const modelCalls = sumFrameModelCalls(frames);
  const hintBrand = isFeatureEnabled("bottleCapture") ? hintBrandFromMetadata(session.metadata) : null;
  const bottle: BottleResolverInput | null = isFeatureEnabled("bottleCapture") ? { hintBrand, frames, modelCalls } : null;
  const outcome = await resolveFromEvidence(evidence, frames.length, userId, bottle);
  // Which deployment read the labels (#625), next to `modelCalls`, so two eval runs can be told apart.
  const labelDeployments = labelDeploymentsFromFrames(frames);
  if (labelDeployments.length > 0) {
    outcome.metadataPatch.resolver = { ...toRecord(outcome.metadataPatch.resolver), labelDeployments };
  }
  return { ...outcome, evidence, frameCount: frames.length, brandLocked: hintBrand !== null, modelCalls };
}

/** `capture.resolved` method: how the session was (or was not) resolved. */
function resolvedMethod(outcome: ResolverDecision): string {
  if (outcome.barcodeVia) return "barcode";
  const resolver = toRecord(outcome.metadataPatch.resolver);
  if (typeof resolver.method === "string") return resolver.method;
  return resolver.step === "matched_by_shade_similarity" || resolver.step === "needs_user_candidate_selection"
    ? "name"
    : "unmatched";
}

function trackCaptureResolved(captureId: string, resolution: SessionResolution): void {
  const resolver = toRecord(resolution.metadataPatch.resolver);
  trackEvent("capture.resolved", {
    captureId,
    method: resolvedMethod(resolution),
    brandLocked: resolution.brandLocked,
    candidateCount: typeof resolver.candidateCount === "number" ? resolver.candidateCount : resolution.candidates.length,
    modelCalls: resolution.modelCalls,
    frames: resolution.frameCount,
  });
}

/** The next photo to ask for, from a resolution and the flow state stored with the session. */
function planFromResolution(state: BottleFlowState, resolution: SessionResolution): CaptureFrameRequestSpec | null {
  const { evidence } = resolution;
  return planNextFrame({
    state,
    frameCount: resolution.frameCount,
    maxFrames: GUIDANCE_CONFIG.maxFrames,
    surfaces: evidence.surfaces,
    // What the resolver counts as the session brand (a hint, a barcode brand, or a read that
    // resolved); without a resolver verdict (barcode match, no frames yet), any brand text.
    brandKnown: resolution.bottle ? resolution.bottle.brand !== null : Boolean(evidence.brand),
    nameRead: Boolean(evidence.shadeName || evidence.shadeNameListed),
    glassHex: Boolean(evidence.glassHex),
    gtinRead: Boolean(evidence.gtin),
    decision: decisionForPlan(resolution),
  });
}

/** True when `after` holds a name, brand, GTIN or glass color that `before` did not. */
function evidenceAdded(before: CaptureEvidence, after: CaptureEvidence): boolean {
  return (
    (!before.gtin && Boolean(after.gtin)) ||
    (!before.shadeName && Boolean(after.shadeName)) ||
    (!before.shadeNameListed && Boolean(after.shadeNameListed)) ||
    (!before.brand && Boolean(after.brand)) ||
    (!before.glassHex && Boolean(after.glassHex))
  );
}

/**
 * Bottle flow step after a frame or a skip: resolve (unless the caller already did), plan the
 * next photo, store the flow counters and the resolver verdict with one metadata update, and
 * report the surface. Throws on failure; the frame path degrades, the skip path surfaces it.
 */
async function advanceBottleFlow(
  session: CaptureSessionRow,
  userId: number,
  step:
    | { kind: "frame"; frameType: CaptureFrameType; quality: Record<string, unknown> | null; priorEvidence: CaptureEvidence }
    | { kind: "skip"; surface: BottleSurface },
  resolution?: SessionResolution | null
): Promise<{ nextFrame: CaptureFrameRequestSpec | null; readSoFar: CaptureReadSummary }> {
  const resolved = resolution ?? (await resolveCaptureSession(session, userId));
  const surface = step.kind === "skip" ? step.surface : parseBottleSurface(step.quality?.surface);
  const frameType = step.kind === "skip" ? BOTTLE_SURFACE_FRAME_TYPE[step.surface] : step.frameType;
  const extracted = step.kind === "frame" && evidenceAdded(step.priorEvidence, resolved.evidence);

  // `session` was read before the photo was: a skip or another photo can have changed the flow
  // since (a client that gave up on this photo and moved on), so the counters are taken from the
  // row as it is now, under the session's lock.
  const nextFrame = await transaction(async (client) => {
    const locked = await lockCaptureSession(client, { userId, captureId: session.captureId });
    // Saved while this photo was being read: keep the resolver step the save wrote, ask nothing.
    if (!locked || isTerminalCaptureStatus(locked.status)) return null;

    let state = readBottleFlowState(locked.metadata);
    if (step.kind === "skip") {
      // The same skip again (its answer was lost): the current ask, not counted as shown once more,
      // or a few retries would use up the asks for the next side and pass it over.
      if (state.skipped.includes(step.surface)) return readLastNextFrame(locked.metadata);
      state = recordSkip(state, step.surface);
    } else {
      const warnings = frameQualityWarningsFromQuality(step.quality);
      // A poor photo that added nothing is retried; one that read something is not.
      state = recordRejected(state, surface && warnings.length > 0 && !extracted ? { surface, warning: warnings[0] } : null);
    }
    const planned = planFromResolution(state, resolved);
    if (planned) state = recordPrompt(state, planned);

    await client.query(
      `UPDATE capture_session
       SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
           updated_at = now()
       WHERE capture_session_id = $1`,
      [
        locked.id,
        {
          ...bottleFlowMetadataPatch(state, planned, toRecord(locked.metadata?.bottle)),
          resolver: resolved.metadataPatch.resolver,
        },
      ]
    );
    return planned;
  });

  if (surface) {
    trackEvent("capture.surface_captured", {
      captureId: session.captureId,
      surface,
      frameType,
      skipped: step.kind === "skip",
      extracted,
    });
  }
  const readSoFar = summarizeCaptureRead(
    resolved.evidence,
    resolved.bottle?.brand ?? null,
    step.kind === "frame" ? step.priorEvidence : undefined
  );
  return { nextFrame, readSoFar };
}

async function resolveFromEvidence(
  evidence: CaptureEvidence,
  frameCount: number,
  userId: number,
  bottle: BottleResolverInput | null = null
): Promise<ResolverDecision> {
  const hasTextEvidence = Boolean(evidence.gtin || evidence.shadeName || evidence.brand);
  const resolverAudit = {
    version: "deterministic-v1",
    frameCount,
    hasTextEvidence,
    evidence: {
      gtin: evidence.gtin ?? null,
      brand: evidence.brand ?? null,
      shadeName: evidence.shadeName ?? null,
      finish: evidence.finish ?? null,
    },
  };

  if (frameCount === 0 && !hasTextEvidence) {
    return {
      status: "needs_question",
      confidence: 0,
      question: buildNeedsFrameQuestion(),
      candidates: [],
      metadataPatch: { resolver: { step: "awaiting_frames", audit: resolverAudit } },
    };
  }

  if (evidence.gtin) {
    const barcodeHit = await resolveByBarcode(evidence.gtin, evidence.gtinFormat, userId);
    if (barcodeHit) {
      const barcodeMatch = barcodeHit.candidate;
      return {
        status: "matched",
        barcodeVia: barcodeHit.via,
        confidence: barcodeMatch.confidence,
        entityType: barcodeMatch.entityType,
        entityId: barcodeMatch.entityId,
        candidates: [barcodeMatch],
        metadataPatch: {
          resolver: {
            step: "matched_by_barcode",
            via: barcodeHit.via,
            gtin: evidence.gtin,
            display: barcodeMatch.display,
            audit: resolverAudit,
          },
        },
      };
    }
  }

  if (bottle) {
    return resolveBottle(
      evidence,
      {
        userId,
        frameCount,
        hintBrand: bottle.hintBrand,
        barcodeBrand: null, // a barcode hit has already matched above
        modelCalls: bottle.modelCalls,
        visionConfidence: visionConfidenceFromFrames(bottle.frames),
      },
      {
        query,
        resolveBrand: (text) => resolveBrandFromText(text, userId),
        globalCandidates: (frameEvidence) => loadBottleGlobalCandidates(frameEvidence, userId, { query }),
        colorDistances: (shadeIds, glassHex) => loadColorDistances(shadeIds, glassHex, userId, { query }),
        finishWords: async () => {
          const catalog = await loadFinishCatalog();
          return [...catalog.validNames, ...catalog.aliases.keys()];
        },
      }
    );
  }

  const shadeCandidates = await resolveShadeCandidates(evidence);
  const topCandidate = shadeCandidates[0];

  if (topCandidate && topCandidate.confidence >= 0.92) {
    return {
      status: "matched",
      confidence: topCandidate.confidence,
      entityType: topCandidate.entityType,
      entityId: topCandidate.entityId,
      candidates: shadeCandidates,
        metadataPatch: {
          resolver: {
            step: "matched_by_shade_similarity",
            topCandidate: topCandidate.display,
            candidateCount: shadeCandidates.length,
            audit: resolverAudit,
          },
        },
      };
  }

  if (topCandidate && topCandidate.confidence >= 0.75) {
    return {
      status: "needs_question",
      confidence: topCandidate.confidence,
      question: buildCandidateQuestion(shadeCandidates),
      candidates: shadeCandidates,
        metadataPatch: {
          resolver: {
            step: "needs_user_candidate_selection",
            candidateCount: shadeCandidates.length,
            topCandidate: topCandidate.display,
            audit: resolverAudit,
          },
        },
      };
  }

  if (!evidence.brand || !evidence.shadeName) {
    return {
      status: "needs_question",
      confidence: topCandidate?.confidence ?? 0,
      question: buildBrandShadeQuestion(),
      candidates: shadeCandidates,
        metadataPatch: {
          resolver: {
            step: "needs_brand_and_shade",
            brand: evidence.brand || null,
            shadeName: evidence.shadeName || null,
            audit: resolverAudit,
          },
        },
      };
  }

  return {
    status: "unmatched",
    confidence: topCandidate?.confidence ?? 0,
    candidates: shadeCandidates,
    metadataPatch: {
      resolver: {
        step: "unmatched_after_resolver",
        brand: evidence.brand,
        shadeName: evidence.shadeName,
        audit: resolverAudit,
      },
    },
  };
}

async function getCaptureSession(captureId: string, userId: number): Promise<CaptureSessionRow | null> {
  const result = await query<CaptureSessionRow>(
    `SELECT
       capture_session_id          AS id,
       capture_uuid::text          AS "captureId",
       status,
       top_confidence              AS "topConfidence",
       accepted_entity_type        AS "acceptedEntityType",
       accepted_entity_id::text    AS "acceptedEntityId",
       metadata
     FROM capture_session
     WHERE capture_uuid = $1::uuid
       AND user_id = $2`,
    [captureId, userId]
  );

  return result.rows[0] ?? null;
}

class CaptureShadeNotFoundError extends Error {
  constructor() {
    super("Shade not found");
    this.name = "CaptureShadeNotFoundError";
  }
}

/**
 * The count of the caller's row once a scanned bottle is in the hand: one more, or exactly one on a
 * wishlist or archived row, which holds no bottles whatever count it kept (the rule of `upsertInventoryItem`).
 */
const BOTTLE_IN_HAND_SQL = `CASE WHEN user_inventory_item.status IN ('wishlist', 'archived') THEN 1
           ELSE LEAST(user_inventory_item.quantity + 1, ${POLISH_MAX_QUANTITY}) END`;

/**
 * Its place then (#1117): a polish the user has stays where it is. One out of the wishlist or the archive is a new
 * bottle, which lives where this scan puts it (`placeId`, a placeholder that may be NULL) or nowhere yet.
 */
const BOTTLE_PLACE_SQL = (userId: string, placeId: string) =>
  `CASE WHEN user_inventory_item.status IN ('wishlist', 'archived') THEN ${OWN_PLACE_SQL(userId, placeId)}
           ELSE user_inventory_item.storage_place_id END`;

/**
 * Save the polish a scan matched: the bottle, the barcode it teaches, and what `undoCaptureSave` needs to
 * take the bottle back ("I didn't buy another"). No note is written: notes are the user's own. Runs under the session's lock.
 */
async function saveScanMatch(
  client: PoolClient,
  session: LockedCaptureSession,
  userId: number,
  match: {
    entityType: "shade" | "sku";
    entityId: number;
    evidence: CaptureEvidence | null;
    barcodeVia?: BarcodeMatchVia;
  },
  placeId: number | null
): Promise<{ inventoryItemId: number; status: PolishStatus; shadeId: number | null }> {
  const { entityType, entityId, evidence, barcodeVia } = match;
  const shadeId = await shadeOfEntity(client, entityType, entityId);
  const before = shadeId === null ? null : await readSavedRow(client, userId, shadeId);
  const saved = await addToInventoryFromMatch(client, userId, entityType, entityId, placeId);
  const gtin = barcodeVia || !evidence?.gtin ? null : normalizeGtin(evidence.gtin, evidence.gtinFormat);
  const barcode = gtin && shadeId !== null ? await readLearnedBarcode(client, userId, gtin.gtin) : null;
  if (evidence) await rememberScannedBarcode(client, userId, session.id, evidence, entityType, entityId, barcodeVia);
  // Not for a row that is about the SKU alone: the undo knows a row by its shade.
  if (shadeId !== null && saved.shadeId === shadeId) {
    await recordSaveUndo(client, { session, userId, shadeId, before, barcode });
  }
  return saved;
}

/** The polish a match is about, for the caches; none for a SKU, whose shade only its save looks up. */
const savedShadeIds = (match: { entityType: "shade" | "sku"; entityId: number }): number[] =>
  match.entityType === "shade" ? [match.entityId] : [];

async function addToInventoryFromMatch(
  client: PoolClient,
  userId: number,
  entityType: "shade" | "sku",
  entityId: number,
  placeId: number | null
): Promise<{ inventoryItemId: number; status: PolishStatus; shadeId: number | null }> {
  if (entityType === "sku") {
    const shadeId = await shadeOfEntity(client, entityType, entityId);

    // A user has at most one row per shade, so the caller's row for the SKU's shade is the one
    // to bump, with or without a sku_id. A row already carrying this SKU wins over a shade row.
    // Locked, so a delete that got there first gives no row here (and an insert below) instead of
    // an update that changes nothing.
    const existing = await client.query<{ id: number }>(
      `SELECT inventory_item_id AS id
       FROM user_inventory_item
       WHERE user_id = $1 AND (sku_id = $2 OR shade_id = $3)
       ORDER BY (sku_id = $2) DESC NULLS LAST, created_at ASC
       LIMIT 1
       FOR NO KEY UPDATE`,
      [userId, entityId, shadeId]
    );

    if (existing.rows.length > 0) {
      const bumped = await client.query<{ status: PolishStatus; shadeId: number | string | null }>(
        `UPDATE user_inventory_item
         SET quantity = ${BOTTLE_IN_HAND_SQL},
             sku_id = COALESCE(sku_id, $3),
             -- Capturing a bottle means the caller has it: a wishlist/archived row becomes owned.
             status = CASE WHEN status IN ('wishlist', 'archived') THEN 'owned' ELSE status END,
             storage_place_id = ${BOTTLE_PLACE_SQL("$2", "$4")},
             updated_at = now()
         WHERE inventory_item_id = $1 AND user_id = $2
         RETURNING status, shade_id AS "shadeId"`,
        [existing.rows[0].id, userId, entityId, placeId]
      );
      const row = bumped.rows[0];
      return { inventoryItemId: existing.rows[0].id, status: row?.status, shadeId: row?.shadeId ? Number(row.shadeId) : null };
    }

    // ON CONFLICT covers a concurrent finalize that inserted the same shade first. The predicate
    // makes the partial idx_user_inventory_unique_shade an arbiter too; without it the race
    // fails on that index instead of bumping.
    const inserted = await client.query<{ id: number; status: PolishStatus }>(
      `INSERT INTO user_inventory_item (user_id, sku_id, shade_id, quantity, status, storage_place_id)
       VALUES ($1, $2, $3, 1, 'owned', ${OWN_PLACE_SQL("$1", "$4")})
       ON CONFLICT (user_id, shade_id) WHERE shade_id IS NOT NULL DO UPDATE
         SET quantity = ${BOTTLE_IN_HAND_SQL},
             sku_id = COALESCE(user_inventory_item.sku_id, EXCLUDED.sku_id),
             status = CASE WHEN user_inventory_item.status IN ('wishlist', 'archived') THEN 'owned'
                           ELSE user_inventory_item.status END,
             storage_place_id = ${BOTTLE_PLACE_SQL("$1", "$4")},
             updated_at = now()
       RETURNING inventory_item_id AS id, status`,
      [userId, entityId, shadeId, placeId]
    );

    return { inventoryItemId: inserted.rows[0].id, status: inserted.rows[0].status, shadeId };
  }

  // A shade offered earlier can have changed since, so refuse shades the caller cannot see (any
  // more): another user's private `user_submitted` shade (or one retired by an admin merge)
  // must not be claimable by id.
  const visible = await client.query(
    `SELECT 1
     FROM shade s
     WHERE s.shade_id = $2
       AND s.merged_into_shade_id IS NULL
       AND (
         s.status <> 'user_submitted'
         OR s.created_by_user_id = $1
         OR EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id AND ui.user_id = $1)
       )
     LIMIT 1`,
    [userId, entityId]
  );
  if (visible.rows.length === 0) {
    throw new CaptureShadeNotFoundError();
  }

  // Locked for the same reason as a SKU's row above.
  const existing = await client.query<{ id: number }>(
    `SELECT inventory_item_id AS id
     FROM user_inventory_item
     WHERE user_id = $1 AND shade_id = $2
     ORDER BY created_at ASC
     LIMIT 1
     FOR NO KEY UPDATE`,
    [userId, entityId]
  );

  if (existing.rows.length > 0) {
    const bumped = await client.query<{ status: PolishStatus }>(
      `UPDATE user_inventory_item
       SET quantity = ${BOTTLE_IN_HAND_SQL},
           status = CASE WHEN status IN ('wishlist', 'archived') THEN 'owned' ELSE status END,
           storage_place_id = ${BOTTLE_PLACE_SQL("$2", "$3")},
           updated_at = now()
       WHERE inventory_item_id = $1 AND user_id = $2
       RETURNING status`,
      [existing.rows[0].id, userId, placeId]
    );
    return { inventoryItemId: existing.rows[0].id, status: bumped.rows[0]?.status, shadeId: entityId };
  }

  const inserted = await client.query<{ id: number; status: PolishStatus }>(
    `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, storage_place_id)
     VALUES ($1, $2, 1, 'owned', ${OWN_PLACE_SQL("$1", "$3")})
     ON CONFLICT (user_id, shade_id) WHERE shade_id IS NOT NULL DO UPDATE
       SET quantity = ${BOTTLE_IN_HAND_SQL},
           status = CASE WHEN user_inventory_item.status IN ('wishlist', 'archived') THEN 'owned'
                         ELSE user_inventory_item.status END,
           storage_place_id = ${BOTTLE_PLACE_SQL("$1", "$3")},
           updated_at = now()
     RETURNING inventory_item_id AS id, status`,
    [userId, entityId, placeId]
  );
  return { inventoryItemId: inserted.rows[0].id, status: inserted.rows[0].status, shadeId: entityId };
}

/**
 * Run `write` (the result of a search) in a transaction that holds the session's lock, unless
 * another request on the scan got there first: a bottle was saved, or the session went from the
 * status this request read (`readStatus`) to a result or a question. Then nothing is written and
 * the session's status comes back, for the caller to answer with (#648).
 */
async function writeScanResult(
  session: { captureId: string; readStatus: CaptureStatus },
  userId: number,
  write: (client: PoolClient, session: LockedCaptureSession) => Promise<void>
): Promise<{ written: true } | { written: false; status: CaptureStatus }> {
  return transaction(async (client) => {
    const locked = await lockCaptureSession(client, { userId, captureId: session.captureId });
    if (!locked) throw new CaptureSessionNotFoundError();
    if (isScanSaved(locked)) return { written: false, status: "matched" };
    if (locked.status !== session.readStatus && locked.status !== "processing") {
      return { written: false, status: locked.status };
    }
    await write(client, locked);
    return { written: true };
  });
}

async function getOpenQuestion(sessionId: number): Promise<CaptureQuestionRow | undefined> {
  const result = await query<CaptureQuestionRow>(
    `SELECT
       capture_question_id::text AS id,
       question_key              AS key,
       prompt,
       question_type             AS type,
       options_json              AS options,
       status,
       created_at::text          AS "createdAt"
     FROM capture_question
     WHERE capture_session_id = $1
       AND status = 'open'
     ORDER BY created_at ASC
     LIMIT 1`,
    [sessionId]
  );

  return result.rows[0];
}

async function startCapture(
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  auth?: AuthResult
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/start");

  try {
    let body: CaptureStartRequest = {};
    try {
      body = ((await readCaptureJson(request, CAPTURE_MAX_JSON_BODY_BYTES)) ?? {}) as CaptureStartRequest;
    } catch (error) {
      if (error instanceof CaptureBodyTooLargeError) return { status: 413, jsonBody: { error: error.message } };
      body = {};
    }

    // An evaluation may name the deployment that reads this session's labels (#625): admins only,
    // from the allow-list. Refused before anything is stored.
    const labelReader = chooseLabelDeployment(body.labelDeployment, auth?.role);
    if (!labelReader.ok) {
      return { status: labelReader.status, jsonBody: { error: labelReader.error } };
    }

    if (jsonTooLarge(body.metadata, CAPTURE_MAX_OBJECT_CHARS)) {
      return { status: 400, jsonBody: { error: "metadata is too large" } };
    }
    if (hasLongTextField(body.metadata)) {
      return { status: 400, jsonBody: { error: CAPTURE_LONG_TEXT_FIELD_ERROR } };
    }

    const captureId = randomUUID();

    const metadata = buildStartCaptureMetadata(body.metadata);

    // Bottle flow: resolve the typed brand hint against the catalog and keep it as the session
    // brand. The raw `metadata.brand` stays for the legacy resolver. Flag off: untouched.
    let brandHint: CaptureBrandHintEcho | undefined;
    const bottleCapture = isFeatureEnabled("bottleCapture");
    // `metadata.bottle` is server-owned; a client-sent one is never kept (flag on or off, so it
    // is not waiting to be read when the flag is turned on).
    delete metadata.bottle;
    // So is the resolver verdict, which the failure report reads (#537).
    delete metadata.resolver;
    // And what a save can take back (`lib/capture-undo.ts`).
    delete metadata.saveUndo;
    // And the label deployment, which only `body.labelDeployment` (checked above) can set.
    delete metadata.labelReader;
    if (labelReader.deployment) metadata.labelReader = { deployment: labelReader.deployment };
    const rawBrand = typeof metadata.brand === "string" ? metadata.brand.trim() : "";
    if (bottleCapture && rawBrand) {
      let resolved = null;
      try {
        resolved = await resolveBrandFromText(rawBrand, userId, undefined, { mode: "hint" });
      } catch (error) {
        // A failed lookup must not block the capture: the hint is kept as typed.
        context.warn(`capture brand hint lookup failed: ${error instanceof Error ? error.message : String(error)}`);
        trackException(error, { area: "capture", stage: "brand-hint" });
      }
      metadata.bottle = {
        brand: { ...toBrandRef(resolved, rawBrand, "hint"), raw: rawBrand },
        prompts: {},
        skipped: [],
      };
      brandHint = toBrandHintEcho(resolved, rawBrand);
    }

    // The first ask: the bottom when the brand is already known, else the front.
    let nextFrame: CaptureFrameRequestSpec | null = null;
    if (bottleCapture) {
      let flow = readBottleFlowState(null);
      nextFrame = planNextFrame({
        state: flow,
        frameCount: 0,
        maxFrames: GUIDANCE_CONFIG.maxFrames,
        surfaces: {},
        brandKnown: Boolean(toRecord(metadata.bottle).brand),
        nameRead: false,
        glassHex: false,
        decision: "none",
      });
      if (nextFrame) flow = recordPrompt(flow, nextFrame);
      metadata.bottle = bottleFlowMetadataPatch(flow, nextFrame, toRecord(metadata.bottle)).bottle;
    }

    const result = await query<{ captureId: string; status: CaptureStatus }>(
      `INSERT INTO capture_session (capture_uuid, user_id, status, metadata)
       VALUES ($1::uuid, $2, 'processing', $3::jsonb)
       RETURNING capture_uuid::text AS "captureId", status`,
      [captureId, userId, metadata]
    );

    const response: CaptureStartResponse = {
      captureId: result.rows[0].captureId,
      status: result.rows[0].status,
      uploadUrls: [],
      guidanceConfig: {
        recommendedFrameTypes: [...GUIDANCE_CONFIG.recommendedFrameTypes],
        maxFrames: GUIDANCE_CONFIG.maxFrames,
      },
    };
    if (bottleCapture) {
      if (brandHint) response.brandHint = brandHint;
      response.nextFrame = nextFrame;
    }
    if (labelReader.deployment) response.labelDeployment = labelReader.deployment;

    return { status: 201, jsonBody: response };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to start capture", "capture.start");
  }
}

/**
 * Release a session's frame blobs after it reaches a terminal state (matched / unmatched). Runs
 * flag on or off (no blobs means nothing to do). Best effort: a failure is logged and the hourly
 * sweep releases whatever is left, so the response is never affected.
 */
async function releaseSessionFrames(
  context: InvocationContext,
  session: { id: number; captureId: string },
  userId: number
): Promise<void> {
  try {
    const mediaContainer = userMediaContainer();
    const warn = (message: string, error?: unknown) => {
      context.warn(`${message}${error ? `: ${error instanceof Error ? error.message : String(error)}` : ""}`);
      if (error) trackException(error, { area: "capture", stage: "release-frames" });
    };
    await releaseCaptureFrames(
      { sessionId: session.id, userId, captureId: session.captureId },
      {
        query,
        deleteBlob: (storageUrl) => deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        warn,
      }
    );
  } catch (error) {
    context.warn(`capture frame release failed: ${error instanceof Error ? error.message : String(error)}`);
    trackException(error, { area: "capture", stage: "release-frames" });
  }
}

/** Photos being read right now, so a client's repeat waits for the first answer (#713). */
const photosBeingRead = new PhotosBeingRead();

/**
 * The answer to a photo the session already holds (#713): the frame stored for it, and what to do
 * next judged from the session as it is now. Reads nothing and writes nothing.
 */
async function answerRepeatedFrame(
  context: InvocationContext,
  session: CaptureSessionRow,
  userId: number,
  frameId: string,
  options: { bottleOn: boolean; barcodeDecoded: boolean }
): Promise<HttpResponseInit> {
  let status = session.status;
  let computed: CaptureCheckResponse | null = null;
  try {
    const current = await getCaptureSession(session.captureId, userId);
    if (current) {
      status = current.status;
      if (options.bottleOn && current.status !== "cancelled") {
        computed = (await computeCaptureCheckWithResolution(current, userId)).response;
      }
    }
  } catch (error) {
    // The frame is saved; the client can still call /check, as after a failed plan.
    context.warn(`capture repeated frame check failed: ${error instanceof Error ? error.message : String(error)}`);
    trackException(error, { area: "capture", stage: "repeated-frame" });
  }
  const response: CaptureFrameResponse = {
    received: true,
    captureId: session.captureId,
    frameId,
    status,
    ...(computed && options.barcodeDecoded ? { check: computed } : {}),
    ...(options.bottleOn
      ? { nextFrame: isTerminalCaptureStatus(status) ? null : (computed?.nextFrame ?? null) }
      : {}),
    ...(computed?.readSoFar ? { readSoFar: computed.readSoFar } : {}),
  };
  return { status: 201, jsonBody: response };
}

async function addCaptureFrame(
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  auth?: AuthResult
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/frame");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  const bottleOn = isFeatureEnabled("bottleCapture");
  const readSignal = AbortSignal.timeout(CAPTURE_READ_BUDGET_MS);
  const timer = createStageTimer();
  // Blob stored for this frame but not yet referenced by a committed row; removed on failure.
  let uploadedFrameUrl: string | null = null;
  // Set while this request is the one reading its photo; called with the answer, or null.
  let finishPhoto: ((answer: HttpResponseInit | null) => void) | null = null;
  try {
    let body: CaptureFrameRequest;
    try {
      body = (await readCaptureJson(request, CAPTURE_MAX_FRAME_BODY_BYTES)) as CaptureFrameRequest;
    } catch (error) {
      if (error instanceof CaptureBodyTooLargeError) {
        return { status: 413, jsonBody: { error: "That photo is too large. Send one under 5 MB." } };
      }
      return { status: 400, jsonBody: { error: "Invalid JSON body" } };
    }

    if (!body?.frameType) {
      return { status: 400, jsonBody: { error: "frameType is required" } };
    }

    const validFrameTypes = new Set(["barcode", "label", "color", "other"]);
    if (!validFrameTypes.has(body.frameType)) {
      return { status: 400, jsonBody: { error: "frameType must be one of: barcode, label, color, other" } };
    }

    if (!body.imageId && !body.imageBlobUrl) {
      return { status: 400, jsonBody: { error: "Either imageId or imageBlobUrl is required" } };
    }

    const session = await getCaptureSession(captureId, userId);
    if (!session) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }

    if (session.status === "cancelled") {
      return { status: 409, jsonBody: { error: "Cannot add frames to a cancelled session" } };
    }

    // A caller may only attach image assets they own; never link another user's media.
    if (body.imageId !== undefined && body.imageId !== null) {
      const requestedImageId = Number(body.imageId);
      if (!Number.isSafeInteger(requestedImageId) || requestedImageId <= 0) {
        return { status: 400, jsonBody: { error: "imageId must be a positive integer" } };
      }
      const owned = await query<{ imageId: string }>(
        `SELECT image_id::text AS "imageId"
         FROM image_asset
         WHERE image_id = $1
           AND owner_type = 'user'
           AND owner_id = $2`,
        [requestedImageId, userId]
      );
      if (owned.rows.length === 0) {
        return { status: 404, jsonBody: { error: "Image not found" } };
      }
      body.imageId = requestedImageId;
    }

    // A full scan (#870) is refused here, before it takes a slot or any work is done on the photo.
    const frameBound = { sessionId: session.id, userId, max: CAPTURE_MAX_SESSION_FRAMES };
    await assertSessionTakesFrame({ query }, frameBound);

    // Per-user cap (#568): once the request is known to be the caller's own and well formed,
    // take one of their frame slots for this hour, before any image work or paid vision call, so
    // the attempt counts whatever happens to the frame after this. Admins are exempt (the bottle
    // eval). The cap fails open: if the reservation cannot be made (a missing table, a saturated
    // pool, a lock timeout) the fault is reported and this instance's in-process limiter decides,
    // so a fault in the cap never stops Rapid Add for everyone.
    const frameLimit = await reserveCaptureFrameFailOpen(
      { userId, role: auth?.role },
      {
        transaction,
        onError: (error) => {
          context.warn(
            `capture frame cap could not be checked, using the in-process limiter: ${error instanceof Error ? error.message : String(error)}`
          );
          trackException(error, { area: "capture", stage: "rate-limit" });
        },
      }
    );
    if (!frameLimit.allowed) {
      context.warn(`capture frame limit reached for user ${userId}: retry after ${frameLimit.retryAfterSeconds}s`);
      trackEvent("capture.rate_limited", {
        userId,
        limit: frameLimit.limit,
        windowSeconds: frameLimit.windowSeconds,
        retryAfterSeconds: frameLimit.retryAfterSeconds,
        source: frameLimit.source ?? "ledger",
      });
      return captureFrameLimitResponse(frameLimit);
    }

    // A barcode the client already decoded on-device (BarcodeDetector / zxing) is trusted
    // evidence when it is a valid GTIN: no OCR, and the verdict goes back in this response.
    // The server owns `quality.ai` (model audits, read back as model calls and the sticker
    // read's confidence) and the vision-derived `extracted` fields; a client never sets them.
    if (jsonTooLarge(body.quality, CAPTURE_MAX_OBJECT_CHARS)) {
      return { status: 400, jsonBody: { error: "quality is too large" } };
    }
    if (hasLongTextField(body.quality)) {
      return { status: 400, jsonBody: { error: CAPTURE_LONG_TEXT_FIELD_ERROR } };
    }
    body.quality = stripServerOwnedQuality(body.quality);
    const frameQuality = toRecord(body.quality);
    const scannedBarcode =
      body.frameType === "barcode" ? normalizeGtin(frameQuality.gtin, frameQuality.barcodeFormat) : null;
    // A wrong check digit is evidence worth looking up but not worth skipping OCR for.
    const decodedBarcode = scannedBarcode?.checkDigitValid ? scannedBarcode : null;

    // Pre-transaction: normalize image and run AI extraction pipeline
    let normalizedImage: PreparedImageInput | null = null;
    let preQualityJson: Record<string, unknown> | null = body.quality ?? null;

    // Always validate imageBlobUrl when present (even alongside imageId) so an unvalidated
    // remote URL can never reach the AI services.
    if (body.imageBlobUrl) {
      const imageBlobUrl = body.imageBlobUrl;
      normalizedImage = await timer.time("prepare", () => normalizeCaptureImageInput(imageBlobUrl, session.captureId));
      if (!body.imageId) {
        preQualityJson = mergeQualityJson(body.quality, normalizedImage.qualityPatch);
      }
    }

    // The same photo again (#713): a repeat takes the first request's answer instead of being read.
    // Nothing is awaited between the last look and the claim, so only one request reads it.
    const photoKey =
      !body.imageId && normalizedImage?.checksumSha256
        ? capturePhotoKey(normalizedImage.checksumSha256, body.frameType, body.quality)
        : null;
    if (photoKey) {
      const readingKey = `${session.id}:${photoKey}`;
      for (let running = photosBeingRead.answerOf(readingKey); running; running = photosBeingRead.answerOf(readingKey)) {
        const answer = await running;
        if (answer) {
          trackEvent("capture.frame_repeated", { captureId: session.captureId, frameType: body.frameType, stillReading: true });
          return { ...answer };
        }
      }
      finishPhoto = photosBeingRead.begin(readingKey);
    }

    // What the session knew before this frame (bottle flow: to tell whether the frame added any).
    const willRead = Boolean(normalizedImage && !decodedBarcode);
    const priorFrames = bottleOn || willRead ? await getCaptureFrameEvidence(session.id) : [];
    const repeatedFrameId = photoKey ? findRepeatedFrame(priorFrames, photoKey) : null;
    if (repeatedFrameId) {
      trackEvent("capture.frame_repeated", { captureId: session.captureId, frameType: body.frameType, stillReading: false });
      const answer = await answerRepeatedFrame(context, session, userId, repeatedFrameId, {
        bottleOn,
        barcodeDecoded: decodedBarcode !== null,
      });
      finishPhoto?.(answer);
      return answer;
    }
    const priorEvidence = bottleOn ? collectCaptureEvidence(session.metadata, priorFrames) : null;

    // Run AI extraction on label/barcode frames (outside transaction to avoid long locks).
    // Only normalized input is forwarded: EXIF-stripped, whitespace-free data URLs or
    // allowlisted storage-account URLs.
    const imageInputForAi = normalizedImage ? normalizedImage.sanitizedImageInput : null;
    let aiExtraction: FrameAiExtractionResult | null = null;
    if (imageInputForAi && !decodedBarcode) {
      const existingEvidence =
        priorEvidence ?? collectCaptureEvidence(session.metadata, priorFrames);
      // Bottle capture reads a data-URL label frame with vision too; a remote URL is OCR-only.
      const stickerContext: StickerReadContext | undefined =
        body.frameType === "label" && bottleOn && imageInputForAi.startsWith("data:")
          ? {
              userId,
              surface: parseBottleSurface(frameQuality.surface),
              brand: await resolveSessionBrand(session.metadata, existingEvidence, userId),
              guideRegion: parseGuideRegion(frameQuality.guideRegion),
            }
          : undefined;
      aiExtraction = await runFrameAiExtraction(
        imageInputForAi,
        body.frameType,
        {
          brand: existingEvidence.brand,
          shadeName: existingEvidence.shadeName,
          finish: existingEvidence.finish,
        },
        stickerContext,
        frameQuality,
        sessionLabelDeployment(session.metadata, auth?.role),
        readSignal,
        timer
      );
      if (readSignal.aborted) {
        context.warn(`capture frame reads ran out of time (${CAPTURE_READ_BUDGET_MS} ms)`);
        trackEvent("capture.read_timed_out", { captureId: session.captureId, frameType: body.frameType });
      }
    }
    // Only a frame that needs no second read can answer for its photo: one whose reads were cut
    // short, failed or found nothing (throttled, an outage) is worth reading again.
    const failedRead = aiExtraction?.ocrFailed ? "ocr" : aiExtraction?.glass?.reason === "model_error" ? "glass" : null;
    if (failedRead) {
      trackEvent("capture.read_failed", { captureId: session.captureId, frameType: body.frameType, read: failedRead });
    }
    const readDone = !readSignal.aborted && !failedRead && Object.keys(aiExtraction?.extracted ?? {}).length > 0;
    if (photoKey && (readDone || !willRead)) preQualityJson = withPhotoKey(preQualityJson, photoKey);

    // Bottle capture keeps the EXIF-stripped bytes as a private blob until the session is
    // resolved (or the sweep expires it). Flag off, no data-URL bytes, an attached imageId, or a
    // session that is already over (matched / unmatched, whose frames are released at that
    // terminal state): nothing is stored and the row keeps the inline placeholder as before.
    const sessionOver = session.status === "matched" || session.status === "unmatched";
    let frameStorageUrl = normalizedImage?.storageUrl ?? null;
    if (
      !sessionOver &&
      normalizedImage?.bytes &&
      normalizedImage.contentType &&
      normalizedImage.extension &&
      normalizedImage.checksumSha256 &&
      !body.imageId &&
      bottleOn
    ) {
      const upload = {
        userId,
        captureId: session.captureId,
        bytes: normalizedImage.bytes,
        contentType: normalizedImage.contentType,
        checksum: normalizedImage.checksumSha256,
        extension: normalizedImage.extension,
      };
      const stored = await timer.time("store", () => storeCaptureFrameBytes(
        upload,
        {
          warn: (message, error) => {
            context.warn(`${message}${error ? `: ${error instanceof Error ? error.message : String(error)}` : ""}`);
            if (error) trackException(error, { area: "capture", stage: "store-frame" });
          },
        }
      ));
      frameStorageUrl = stored.storageUrl;
      if (stored.stored) uploadedFrameUrl = stored.storageUrl;
    }

    const result = await timer.time("save", () => transaction(async (client) => {
      // First, as for every write to a scan; its metadata is the session's as it is now, not as it
      // was before the photo was read.
      const locked = await lockCaptureSession(client, { userId, captureId: session.captureId });
      if (!locked) throw new CaptureSessionNotFoundError();
      await assertSessionTakesFrame(client, frameBound);
      let imageId = body.imageId ?? null;
      let qualityJson = preQualityJson;
      const hasAiExtracted = Boolean(aiExtraction && Object.keys(aiExtraction.extracted).length > 0);

      // Merge AI extraction results into quality_json.extracted. A color frame that measured
      // nothing has an empty `extracted` and leaves the request's evidence alone.
      if (aiExtraction) {
        const ocrRawTextRaw = aiExtraction.ocrRawText;
        const ocrRawText = ocrRawTextRaw
          ? ocrRawTextRaw.length > MAX_CAPTURE_AI_RAW_TEXT_CHARS
            ? `${ocrRawTextRaw.slice(0, MAX_CAPTURE_AI_RAW_TEXT_CHARS)}…`
            : ocrRawTextRaw
          : undefined;
        qualityJson = mergeQualityJson(qualityJson ?? undefined, {
          ...(hasAiExtracted ? { extracted: aiExtraction.extracted } : {}),
          ai: {
            ocrRawText,
            ocrLines: aiExtraction.ocrLines,
            ...(aiExtraction.ocrFailed ? { ocrFailed: true } : {}),
            ocrConfidence: aiExtraction.ocrConfidence,
            ocrBarcodeCount: aiExtraction.ocrBarcodeCount,
            llmConfidence: aiExtraction.llmConfidence,
            llmDeployment: aiExtraction.llmDeployment,
            glass: aiExtraction.glass,
            sticker: aiExtraction.sticker,
            processedAt: new Date().toISOString(),
          },
        });
      }

      const normalizedExtraction = extractFrameEvidence(qualityJson);
      if (normalizedExtraction && !hasAiExtracted) {
        // AI produced nothing, so whatever `extracted` holds came from the client. Its own
        // `source` was stripped on ingest, so mark it here: client evidence is typed text
        // (`request_quality`), never a pipeline read.
        qualityJson = mergeQualityJson(qualityJson ?? undefined, {
          extracted: { ...normalizedExtraction, source: "request_quality" },
        });
      }
      const ingestMetadataPatch = buildIngestMetadataPatch(
        locked.metadata,
        body.frameType,
        Boolean(normalizedExtraction || hasAiExtracted),
        hasAiExtracted ? "pipeline" : normalizedExtraction ? "request_quality" : "none"
      );

      if (!imageId && body.imageBlobUrl) {
        if (!normalizedImage) {
          throw new CaptureInputError("Failed to normalize image input");
        }
        const imageResult = await client.query<{ imageId: string }>(
          `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256, captured_at)
           VALUES ('user', $1, $2, $3, now())
           RETURNING image_id::text AS "imageId"`,
          [userId, frameStorageUrl ?? normalizedImage.storageUrl, normalizedImage.checksumSha256]
        );
        imageId = parseInt(imageResult.rows[0].imageId, 10);
      }

      const frameResult = await client.query<{ frameId: string }>(
        `INSERT INTO capture_frame (capture_session_id, image_id, frame_type, quality_json)
         VALUES ($1, $2, $3, $4::jsonb)
         RETURNING capture_frame_id::text AS "frameId"`,
        [session.id, imageId, body.frameType, qualityJson]
      );

      await client.query(
        `UPDATE capture_session
         SET metadata = COALESCE(metadata, '{}'::jsonb) || $2::jsonb,
             updated_at = now()
         WHERE capture_session_id = $1`,
        [session.id, ingestMetadataPatch]
      );

      return frameResult.rows[0];
    }));
    uploadedFrameUrl = null; // committed: the blob is now referenced

    let check: CaptureCheckResponse | undefined;
    let checkResolution: SessionResolution | null = null;
    if (decodedBarcode) {
      try {
        const refreshed = await getCaptureSession(captureId, userId);
        if (refreshed && refreshed.status !== "cancelled") {
          const computed = await computeCaptureCheckWithResolution(refreshed, userId);
          check = computed.response;
          checkResolution = computed.resolution;
          trackCaptureChecked(check, "barcode_frame");
        }
      } catch (error) {
        // The frame is saved; the client can still call /check or /finalize.
        context.warn(`capture frame check failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    // Bottle flow: plan the next photo. The frame is saved either way, so a planning failure
    // degrades to "nothing more to ask" (the client then calls /check).
    // A finished session (matched / unmatched) takes no more asks: planning would overwrite the
    // finalize or create audit in `metadata.resolver`.
    let nextFrame: CaptureFrameRequestSpec | null = null;
    let readSoFar: CaptureReadSummary | undefined;
    if (bottleOn && priorEvidence && !isTerminalCaptureStatus(session.status)) {
      try {
        const step = { kind: "frame" as const, frameType: body.frameType, quality: preQualityJson, priorEvidence };
        ({ nextFrame, readSoFar } = await timer.time("plan", () =>
          advanceBottleFlow(session, userId, step, checkResolution)
        ));
      } catch (error) {
        context.warn(`capture next-frame planning failed: ${error instanceof Error ? error.message : String(error)}`);
        trackException(error, { area: "capture", stage: "next-frame" });
      }
    }

    trackEvent("capture.frame_timing", {
      captureId: session.captureId,
      frameType: body.frameType,
      surface: parseBottleSurface(frameQuality.surface),
      ...timer.timings(),
    });

    const response: CaptureFrameResponse = {
      received: true,
      captureId: session.captureId,
      frameId: result.frameId,
      status: session.status,
      ...(check ? { check } : {}),
      ...(bottleOn ? { nextFrame } : {}),
      ...(readSoFar ? { readSoFar } : {}),
    };

    const answer: HttpResponseInit = { status: 201, jsonBody: response };
    finishPhoto?.(answer);
    return answer;
  } catch (error: any) {
    if (uploadedFrameUrl) {
      // Not linked to any row: remove it so a failed frame leaves no private media behind.
      try {
        await deleteBlobFromStorageUrl(uploadedFrameUrl, { allowedContainers: [userMediaContainer()] });
      } catch (deleteError) {
        context.warn(
          `capture frame blob cleanup failed: ${deleteError instanceof Error ? deleteError.message : String(deleteError)}`
        );
      }
    }
    if (error instanceof CaptureInputError) {
      return { status: 400, jsonBody: { error: error.message } };
    }
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    if (error instanceof CaptureSessionFullError) {
      trackEvent("capture.session_full", { captureId, limit: CAPTURE_MAX_SESSION_FRAMES });
      return { status: 409, jsonBody: { error: error.message, code: "capture_session_full" } };
    }
    return internalServerError(context, error, "Failed to save capture frame", "capture.frame");
  } finally {
    finishPhoto?.(null); // no-op once answered
  }
}

async function finalizeCapture(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/finalize");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  try {
    // Clients from before places (#1117) send no body.
    const body: CaptureFinalizeRequest = request.headers.get("content-type")?.includes("json")
      ? await readJsonObject(request, 1024)
      : {};
    const placeId = readScanPlace(body.storagePlaceId);
    const session = await getCaptureSession(captureId, userId);
    if (!session) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }

    if (session.status === "matched" || session.status === "unmatched" || session.status === "cancelled") {
      const existingQuestion = await getOpenQuestion(session.id);
      const response: CaptureFinalizeResponse = {
        captureId: session.captureId,
        status: session.status,
        question: toCaptureQuestion(existingQuestion),
      };
      return { status: 200, jsonBody: response };
    }
    // Before the match is looked for. One deleted while it is leaves the bottle without a place, or, deleted in the
    // very moment of the save, answers 404 like this check, with nothing saved (`isPlaceDeletedMeanwhile`).
    await assertOwnPlace({ query }, userId, placeId);
    const finalizeStartedAt = new Date().toISOString();
    const finalizeRunId = randomUUID();
    const outcome = await resolveCaptureSession(session, userId);
    const metadataPatch = withFinalizeAuditPatch(
      session.metadata,
      outcome.metadataPatch,
      outcome.status,
      finalizeRunId,
      finalizeStartedAt
    );
    trackEvent("capture.finalized", {
      captureId: session.captureId,
      outcome: outcome.status,
      confidence: outcome.confidence,
      runId: finalizeRunId,
    });
    trackCaptureResolved(session.captureId, outcome);

    const scan = { captureId: session.captureId, readStatus: session.status };
    /** Another request on the scan finished first: its result, with nothing written by this one. */
    const answerWithCurrent = async (status: CaptureStatus): Promise<HttpResponseInit> => {
      if (status === "matched") {
        await invalidatePolishCachesForUser(userId, outcome.status === "matched" ? savedShadeIds(outcome) : []);
      }
      const response: CaptureFinalizeResponse = {
        captureId: session.captureId,
        status,
        question: status === "needs_question" ? toCaptureQuestion(await getOpenQuestion(session.id)) : undefined,
      };
      return { status: 200, jsonBody: response };
    };

    if (outcome.status === "matched") {
      let ended: EndedCaptureSession | null = null;
      let shadeIds = savedShadeIds(outcome);
      const result = await writeScanResult(scan, userId, async (client, locked) => {
        const saved = await saveScanMatch(client, locked, userId, outcome, placeId);
        const { inventoryItemId, status: savedStatus } = saved;
        if (saved.shadeId !== null) shadeIds = [saved.shadeId];

        await client.query(
          `UPDATE capture_question
           SET status = 'expired'
           WHERE capture_session_id = $1
             AND status = 'open'`,
          [session.id]
        );

        await client.query(
          `UPDATE capture_session
           SET status = 'matched',
               top_confidence = $2,
               accepted_entity_type = $3,
               accepted_entity_id = $4,
               metadata = COALESCE(metadata, '{}'::jsonb)
                 || $5::jsonb
                 || jsonb_build_object('inventoryItemId', $6::bigint),
               updated_at = now()
           WHERE capture_session_id = $1`,
          [
            session.id,
            outcome.confidence,
            outcome.entityType,
            outcome.entityId,
            metadataPatch,
            inventoryItemId,
          ]
        );
        const recorded = await recordCaptureOutcome(client, {
          userId,
          captureId: session.captureId,
          outcome: captureOutcomeForStatus(savedStatus),
        });
        ended = recorded?.ended ?? null;
      });
      if (!result.written) return await answerWithCurrent(result.status);
      reportScanEnded(ended);
      // Rapid Add added a bottle: drop the caller's polish list, that polish and the collection stats caches.
      await invalidatePolishCachesForUser(userId, shadeIds);
      await releaseSessionFrames(context, session, userId);

      const response: CaptureFinalizeResponse = {
        captureId: session.captureId,
        status: "matched",
      };
      return { status: 200, jsonBody: response };
    }

    if (outcome.status === "needs_question") {
      let question: CaptureQuestionRow | undefined;
      const result = await writeScanResult(scan, userId, async (client) => {
        await client.query(
          `UPDATE capture_question
           SET status = 'expired'
           WHERE capture_session_id = $1
             AND status = 'open'`,
          [session.id]
        );

        await client.query(
          `UPDATE capture_session
           SET status = 'needs_question',
               top_confidence = $2,
               accepted_entity_type = NULL,
               accepted_entity_id = NULL,
               metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
               updated_at = now()
           WHERE capture_session_id = $1`,
          [session.id, outcome.confidence, metadataPatch]
        );

        const inserted = await client.query<CaptureQuestionRow>(
          `INSERT INTO capture_question
             (capture_session_id, question_key, prompt, question_type, options_json, status)
           VALUES ($1, $2, $3, $4, $5::jsonb, 'open')
           RETURNING
             capture_question_id::text AS id,
             question_key              AS key,
             prompt,
             question_type             AS type,
             options_json              AS options,
             status,
             created_at::text          AS "createdAt"`,
          [
            session.id,
            outcome.question.key,
            outcome.question.prompt,
            outcome.question.type,
            serializeQuestionOptions(outcome.question.options),
          ]
        );

        question = inserted.rows[0];
      });
      if (!result.written) return await answerWithCurrent(result.status);

      const response: CaptureFinalizeResponse = {
        captureId: session.captureId,
        status: "needs_question",
        question: toCaptureQuestion(question),
      };
      return { status: 200, jsonBody: response };
    }

    const result = await writeScanResult(scan, userId, async (client) => {
      await client.query(
        `UPDATE capture_question
         SET status = 'expired'
         WHERE capture_session_id = $1
           AND status = 'open'`,
        [session.id]
      );

      await client.query(
        `UPDATE capture_session
         SET status = 'unmatched',
             top_confidence = $2,
             accepted_entity_type = NULL,
             accepted_entity_id = NULL,
             metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb,
             updated_at = now()
         WHERE capture_session_id = $1`,
        [session.id, outcome.confidence, metadataPatch]
      );
    });
    if (!result.written) return await answerWithCurrent(result.status);

    await releaseSessionFrames(context, session, userId);

    const response: CaptureFinalizeResponse = {
      captureId: session.captureId,
      status: "unmatched",
    };
    return { status: 200, jsonBody: response };
  } catch (error: any) {
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
    const placeAnswer = storagePlaceAnswer(error);
    if (placeAnswer) return placeAnswer;
    return internalServerError(context, error, "Failed to finalize capture", "capture.finalize");
  }
}

/**
 * Display data for a session's already-accepted entity (a finalized/answered match), so a
 * check on a matched session reports what was accepted instead of re-running the resolver.
 */
async function describeCaptureEntity(
  entityType: "shade" | "sku",
  entityId: number
): Promise<CaptureMatchCandidate> {
  if (entityType === "sku") {
    const result = await query<{
      shadeId: string | null;
      brand: string | null;
      productName: string | null;
      shadeName: string | null;
    }>(
      `SELECT
         s.shade_id::text        AS "shadeId",
         b.name_canonical        AS brand,
         s.product_name          AS "productName",
         sh.shade_name_canonical AS "shadeName"
       FROM sku s
       LEFT JOIN brand b ON s.brand_id = b.brand_id
       LEFT JOIN shade sh ON s.shade_id = sh.shade_id
       WHERE s.sku_id = $1`,
      [entityId]
    );
    const row = result.rows[0];
    return {
      entityType,
      entityId,
      shadeId: row?.shadeId ? parseInt(row.shadeId, 10) : null,
      display: [row?.brand, row?.productName || row?.shadeName || `SKU ${entityId}`]
        .filter(Boolean)
        .join(" — "),
      confidence: 1,
    };
  }

  const result = await query<{ brand: string | null; shadeName: string | null }>(
    `SELECT
       b.name_canonical       AS brand,
       s.shade_name_canonical AS "shadeName"
     FROM shade s
     LEFT JOIN brand b ON s.brand_id = b.brand_id
     WHERE s.shade_id = $1`,
    [entityId]
  );
  const row = result.rows[0];
  return {
    entityType,
    entityId,
    shadeId: entityId,
    display: [row?.brand, row?.shadeName || `Shade ${entityId}`].filter(Boolean).join(" — "),
    confidence: 1,
  };
}

function sameEntity(a: CaptureMatchCandidate, b: CaptureMatchCandidate): boolean {
  return a.entityType === b.entityType && a.entityId === b.entityId;
}

type SwatchLook = { hex?: string; finishes: string[]; extraColors?: ExtraColor[] };

/** What a swatch of each shade shows: its display hex (vendor > detected > name), and the finishes it is painted with. */
async function loadSwatchLooks(shadeIds: Array<number | null>): Promise<Map<string, SwatchLook>> {
  const ids = Array.from(new Set(shadeIds.filter((id): id is number => id !== null)));
  const looks = new Map<string, SwatchLook>();
  if (ids.length === 0) return looks;
  const result = await query<{
    shadeId: string;
    vendorHex: string | null;
    detectedHex: string | null;
    nameHex: string | null;
    finishes: string[] | null;
    extraColors?: ExtraColor[] | null;
  }>(
    `SELECT shade_id::text AS "shadeId", vendor_hex AS "vendorHex", detected_hex AS "detectedHex", name_hex AS "nameHex",
            CASE WHEN cardinality(finishes) > 0 THEN finishes
                 WHEN NULLIF(btrim(finish), '') IS NOT NULL THEN ARRAY[finish]::text[] END AS finishes,
            ${EXTRA_COLORS_JSON_SQL} AS "extraColors"
     FROM shade s
     WHERE shade_id = ANY($1::bigint[])`,
    [ids]
  );
  for (const row of result.rows) {
    const hex = resolveDisplayHex({
      vendorHex: row.vendorHex ?? undefined,
      detectedHex: row.detectedHex ?? undefined,
      nameHex: row.nameHex ?? undefined,
    });
    looks.set(row.shadeId, {
      ...(hex ? { hex } : {}),
      finishes: row.finishes ?? [],
      ...(row.extraColors ? { extraColors: row.extraColors } : {}),
    });
  }
  return looks;
}

/** The finish catalog's names and aliases; undefined (the built-in words) when it cannot be loaded. */
async function loadFinishWordList(): Promise<string[] | undefined> {
  try {
    const catalog = await loadFinishCatalog();
    return [...catalog.validNames, ...catalog.aliases.keys()];
  } catch {
    return undefined;
  }
}

/**
 * The read-only check verdict for a session (shared by POST /check and the decoded-barcode
 * frame response) plus the resolution it ran (null when the session was already accepted).
 */
async function computeCaptureCheckWithResolution(
  session: CaptureSessionRow,
  userId: number
): Promise<{ response: CaptureCheckResponse; resolution: SessionResolution | null }> {
  let resolution: SessionResolution | null = null;
  let outcome: CaptureCheckResponse["outcome"];
  let confidence: number;
  let match: CaptureMatchCandidate | null = null;
  let candidates: CaptureMatchCandidate[];
  let questionKey: string | undefined;

  const acceptedEntityId = session.acceptedEntityId ? parseInt(session.acceptedEntityId, 10) : NaN;
  if (session.status === "matched" && session.acceptedEntityType && Number.isInteger(acceptedEntityId)) {
    // Already finalized/answered: report the accepted entity, don't second-guess it.
    const accepted = await describeCaptureEntity(session.acceptedEntityType, acceptedEntityId);
    match = { ...accepted, confidence: parseNumeric(session.topConfidence) ?? accepted.confidence };
    outcome = "matched";
    confidence = match.confidence;
    candidates = [match];
  } else {
    const resolved = await resolveCaptureSession(session, userId);
    resolution = resolved;
    outcome = resolved.status;
    confidence = resolved.confidence;
    candidates = resolved.candidates;
    if (resolved.status === "matched") {
      const { entityType, entityId } = resolved;
      const found = candidates.find((c) => c.entityType === entityType && c.entityId === entityId);
      match = found ?? (await describeCaptureEntity(entityType, entityId));
      if (!found) {
        candidates = [match, ...candidates];
      }
    } else if (resolved.status === "needs_question") {
      questionKey = resolved.question.key;
    }
  }

  const ownerships = await loadInventoryOwnership(
    userId,
    candidates.map((c) => ({
      shadeId: c.shadeId === null ? null : String(c.shadeId),
      skuId: c.entityType === "sku" ? String(c.entityId) : null,
    }))
  );
  const looks = await loadSwatchLooks(candidates.map((c) => c.shadeId));
  const checkCandidates: CaptureCheckCandidate[] = candidates.map((c, i) => {
    const look = c.shadeId === null ? undefined : looks.get(String(c.shadeId));
    return {
      entityType: c.entityType,
      entityId: String(c.entityId),
      shadeId: c.shadeId === null ? null : String(c.shadeId),
      display: c.display,
      confidence: c.confidence,
      ownership: ownerships[i],
      ...(look?.hex ? { hex: look.hex } : {}),
      ...(look?.finishes.length ? { finishes: look.finishes } : {}),
      ...(look?.extraColors ? { extraColors: look.extraColors } : {}),
      ...(c.brandId !== undefined ? { brandId: String(c.brandId) } : {}),
      // Measured against a color the model did not pick, it would say something about the wrong thing.
      ...(typeof c.colorDistance === "number" && !resolution?.evidence.glassHexGuessed ? { colorDistance: c.colorDistance } : {}),
    };
  });
  // Without a brand the resolver suggests nothing, but what was read still fills the new-shade card.
  // Only the answer changes: the photo plan and the verdict never see it.
  const suggestedShade =
    resolution?.bottle?.suggestedShade ??
    (resolution?.bottle && outcome !== "matched"
      ? suggestedShadeFromReads(resolution.evidence, await loadFinishWordList())
      : null);
  const matched = match;
  const matchIndex = matched ? candidates.findIndex((c) => sameEntity(c, matched)) : -1;

  const response: CaptureCheckResponse = {
    captureId: session.captureId,
    status: session.status,
    outcome,
    confidence,
    match: matchIndex >= 0 ? checkCandidates[matchIndex] : undefined,
    candidates: checkCandidates,
    questionKey,
    ...(isFeatureEnabled("bottleCapture")
      ? { nextFrame: resolution ? planFromResolution(readBottleFlowState(session.metadata), resolution) : null }
      : {}),
    ...(isFeatureEnabled("bottleCapture") && resolution
      ? { readSoFar: summarizeCaptureRead(resolution.evidence, resolution.bottle?.brand ?? null) }
      : {}),
    ...(suggestedShade ? { suggestedShade } : {}),
    ...(resolution?.bottle?.brandConflict ? { brandConflict: resolution.bottle.brandConflict } : {}),
  };
  return { response, resolution };
}

function trackCaptureChecked(response: CaptureCheckResponse, trigger: "check" | "barcode_frame"): void {
  trackEvent("capture.checked", {
    captureId: response.captureId,
    outcome: response.outcome,
    confidence: response.confidence,
    relationship: response.match?.ownership.relationship ?? "none",
    candidateCount: response.candidates.length,
    trigger,
  });
}

/**
 * POST /api/capture/{captureId}/check — "do I own this?" without buying it.
 *
 * Runs the same resolver as finalize, then reports the caller's relationship
 * (owned/wishlisted/notOwned) to the match and to each candidate. Strictly read-only:
 * only SELECTs, no transaction, and nothing is written to inventory, inventory_event,
 * capture_session (status/metadata), capture_question or capture_answer. The session
 * stays exactly as it was, so a later finalize still resolves and adds as before. The one
 * exception is `matched_shade_id`, for a caller who has inventory mode (`rememberConfidentMatch`).
 */
async function checkCapture(
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  auth?: AuthResult
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/check");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  try {
    const session = await getCaptureSession(captureId, userId);
    if (!session) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    if (session.status === "cancelled") {
      return { status: 409, jsonBody: { error: "Cannot check a cancelled session" } };
    }

    const { response, resolution } = await computeCaptureCheckWithResolution(session, userId);

    trackCaptureChecked(response, "check");
    if (resolution) trackCaptureResolved(session.captureId, resolution);
    // Inventory mode only: what an automatic add of this scan may add (#533).
    if (evaluateFeatures(await loadFeatureRows(), { userId, role: auth?.role ?? "user" }).inventoryMode) {
      await rememberConfidentMatch({ userId, captureId: session.captureId, response });
    }

    return { status: 200, jsonBody: response };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to check capture", "capture.check");
  }
}

/**
 * POST /api/capture/{captureId}/dismiss — the user moved on from the scan without saving it.
 * Adds and wishlists are recorded by the routes that perform them, so this is the only ending a
 * client reports; it never replaces one of those, whichever request lands first.
 */
async function dismissCapture(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/dismiss");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  try {
    const session = await getCaptureSession(captureId, userId);
    // The lock is a statement of its own, before the update, as for every save (#766): see
    // `RECORD_CAPTURE_OUTCOME_SQL`.
    const recorded = session
      ? await transaction(async (client) =>
          (await lockCaptureSession(client, { userId, captureId: session.captureId }))
            ? recordCaptureOutcome(client, { userId, captureId: session.captureId, outcome: "dismissed" })
            : null
        )
      : null;
    if (!session || !recorded) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    reportScanEnded(recorded.ended);
    const response: CaptureDismissResponse = {
      captureId: session.captureId,
      outcome: recorded.outcome ?? "dismissed",
    };
    return { status: 200, jsonBody: response };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to dismiss capture", "capture.dismiss");
  }
}

/** How the caller's session ended, if it has, and the sides it holds a photo of: what a page that was reloaded needs. */
async function getSessionPhotos(
  sessionId: number,
  userId: number
): Promise<{ outcome: CaptureSessionOutcome | null; surfaces: BottleSurface[] }> {
  const { rows } = await query<{ outcome: CaptureSessionOutcome | null; surfaces: unknown[] | null }>(
    `SELECT cs.outcome,
            (SELECT array_agg(DISTINCT cf.quality_json->>'surface')
             FROM capture_frame cf
             WHERE cf.capture_session_id = cs.capture_session_id) AS surfaces
     FROM capture_session cs
     WHERE cs.capture_session_id = $1
       AND cs.user_id = $2`,
    [sessionId, userId]
  );
  const taken = (rows[0]?.surfaces ?? []).map((surface) => parseBottleSurface(surface));
  return { outcome: rows[0]?.outcome ?? null, surfaces: BOTTLE_SURFACES.filter((surface) => taken.includes(surface)) };
}

async function getCaptureStatus(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("GET /api/capture/{captureId}/status");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  try {
    const session = await getCaptureSession(captureId, userId);
    if (!session) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }

    const [question, photos] = await Promise.all([getOpenQuestion(session.id), getSessionPhotos(session.id, userId)]);

    const response: CaptureStatusResponse = {
      captureId: session.captureId,
      status: session.status,
      topConfidence: parseNumeric(session.topConfidence),
      acceptedEntityType: session.acceptedEntityType || undefined,
      acceptedEntityId: session.acceptedEntityId || undefined,
      metadata: session.metadata || undefined,
      question: toCaptureQuestion(question),
      ...(photos.outcome ? { outcome: photos.outcome } : {}),
      // A session that is over asks for no more photos, whatever was planned last.
      ...(isFeatureEnabled("bottleCapture")
        ? {
            nextFrame: isTerminalCaptureStatus(session.status) ? null : readLastNextFrame(session.metadata),
            photographed: photos.surfaces,
            skipped: readBottleFlowState(session.metadata).skipped,
          }
        : {}),
    };

    return { status: 200, jsonBody: response };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to fetch capture status", "capture.status");
  }
}

/** Matched, unmatched or cancelled: the session takes no more photo asks. */
function isTerminalCaptureStatus(status: CaptureStatus): boolean {
  return status === "matched" || status === "unmatched" || status === "cancelled";
}

/** Bottle flow: the user skipped a photo. Records it, re-plans and answers with the next ask. */
async function skipBottleSurface(captureId: string, surface: BottleSurface, userId: number): Promise<HttpResponseInit> {
  const session = await getCaptureSession(captureId, userId);
  if (!session) {
    return { status: 404, jsonBody: { error: "Capture session not found" } };
  }
  if (isTerminalCaptureStatus(session.status)) {
    // Over: no re-resolve and no metadata write.
    return { status: 409, jsonBody: { error: `Cannot skip a photo on a ${session.status} session` } };
  }
  const { nextFrame, readSoFar } = await advanceBottleFlow(session, userId, { kind: "skip", surface });
  const response: CaptureAnswerResponse = {
    captureId: session.captureId,
    status: session.status,
    question: toCaptureQuestion(await getOpenQuestion(session.id)),
    nextFrame,
    readSoFar,
  };
  return { status: 200, jsonBody: response };
}

async function answerCaptureQuestion(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/answer");

  const captureId = request.params.captureId;
  if (!captureId) {
    return { status: 400, jsonBody: { error: "Capture id is required" } };
  }
  if (!isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }

  try {
    let body: CaptureAnswerRequest;
    try {
      body = (await readCaptureJson(request, CAPTURE_MAX_JSON_BODY_BYTES)) as CaptureAnswerRequest;
    } catch (error) {
      if (error instanceof CaptureBodyTooLargeError) return { status: 413, jsonBody: { error: error.message } };
      return { status: 400, jsonBody: { error: "Invalid JSON body" } };
    }
    if (body?.skipSurface !== undefined) {
      if (!isFeatureEnabled("bottleCapture")) {
        // Flag off: skipSurface does not exist, so a bare one is the old "answer is required".
        return {
          status: 400,
          jsonBody: { error: body.answer === undefined ? "answer is required" : "skipSurface is not enabled" },
        };
      }
      if (body.answer !== undefined) {
        return { status: 400, jsonBody: { error: "Send either answer or skipSurface, not both" } };
      }
      const skipped = parseBottleSurface(body.skipSurface);
      if (!skipped) {
        return { status: 400, jsonBody: { error: `skipSurface must be one of: ${BOTTLE_SURFACES.join(", ")}` } };
      }
      return await skipBottleSurface(captureId, skipped, userId);
    }
    if (body?.answer === undefined) {
      return { status: 400, jsonBody: { error: "answer is required" } };
    }
    const placeId = readScanPlace(body.storagePlaceId);
    await assertOwnPlace({ query }, userId, placeId);
    if (jsonTooLarge(body.answer, CAPTURE_MAX_ANSWER_CHARS)) {
      return { status: 400, jsonBody: { error: "answer is too long" } };
    }
    let requestedQuestionId: number | null = null;
    if (body.questionId !== undefined) {
      requestedQuestionId = parseInt(body.questionId, 10);
      if (!Number.isInteger(requestedQuestionId) || requestedQuestionId <= 0) {
        return { status: 400, jsonBody: { error: "questionId must be a positive integer when provided" } };
      }
    }

    const session = await getCaptureSession(captureId, userId);
    if (!session) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }

    // The question that was asked, also when it is closed by now: a repeat of an answer that went
    // through gets the scan's result below, not a 404. Without an id, the open one, else the newest.
    const askedQuestion = (
      await query<CaptureQuestionRow>(
        `SELECT
           capture_question_id::text AS id,
           question_key              AS key,
           prompt,
           question_type             AS type,
           options_json              AS options,
           status,
           created_at::text          AS "createdAt"
         FROM capture_question
         WHERE capture_session_id = $1
           AND ($2::bigint IS NULL OR capture_question_id = $2::bigint)
         ORDER BY (status = 'open') DESC, capture_question_id DESC
         LIMIT 1`,
        [session.id, requestedQuestionId]
      )
    ).rows[0];

    if (!askedQuestion) {
      return { status: 404, jsonBody: { error: "No open question found for this capture session" } };
    }

    const normalizedAnswer = normalizeAnswerForQuestion(askedQuestion.key, body.answer);
    if (hasLongTextField(normalizedAnswer)) {
      return { status: 400, jsonBody: { error: "answer is too long" } };
    }
    const answerJson = JSON.stringify(normalizedAnswer);

    let updatedStatus: CaptureStatus = "processing";
    // A picked candidate can teach the scanned GTIN (#21); read the evidence before writing.
    const answerEvidence =
      askedQuestion.key === "candidate_select"
        ? collectCaptureEvidence(session.metadata, await getCaptureFrameEvidence(session.id))
        : null;

    let ended: EndedCaptureSession | null = null;
    // The typed answer is stored but its search may not have run yet.
    let searchAgain = body.answer !== "skip" && askedQuestion.key !== "candidate_select";
    const selectedShadeId =
      askedQuestion.key === "candidate_select" && body.answer !== "skip"
        ? extractSelectedEntityId(normalizedAnswer)
        : null;
    // Only a shade the scan offered can be picked (#712). Refused before anything is written, so the
    // question stays open.
    if (
      askedQuestion.key === "candidate_select" &&
      body.answer !== "skip" &&
      !(selectedShadeId && isOfferedShade(askedQuestion.options, selectedShadeId))
    ) {
      return { status: 400, jsonBody: { error: "answer must be one of the shades offered, or skip" } };
    }
    await transaction(async (client) => {
      const locked = await lockCaptureSession(client, { userId, captureId: session.captureId });
      if (!locked) throw new CaptureSessionNotFoundError();
      const question = (
        await client.query<{ status: string; newest: boolean }>(
          `SELECT q.status,
                  NOT EXISTS (
                    SELECT 1 FROM capture_question later
                    WHERE later.capture_session_id = q.capture_session_id
                      AND later.capture_question_id > q.capture_question_id
                  ) AS newest
           FROM capture_question q
           WHERE q.capture_question_id = $1`,
          [parseInt(askedQuestion.id, 10)]
        )
      ).rows[0];
      if (question?.status !== "open" || (selectedShadeId && isScanSaved(locked))) {
        // Another request on the scan answered first (#648): nothing is written again. If it has
        // not finished the search that follows a typed answer (or died before it), this one runs
        // it too, and whichever ends first saves (`writeScanResult`). A question that others came
        // after had its search long ago.
        updatedStatus = isScanSaved(locked) ? "matched" : locked.status;
        searchAgain =
          askedQuestion.key !== "candidate_select" && question?.status === "answered" && question.newest;
        return;
      }

      await client.query(
        `INSERT INTO capture_answer (capture_question_id, user_id, answer_json)
         VALUES ($1, $2, $3::jsonb)`,
        [parseInt(askedQuestion.id, 10), userId, answerJson]
      );

      await client.query(
        `UPDATE capture_question
         SET status = CASE WHEN $2::jsonb = '"skip"'::jsonb THEN 'skipped' ELSE 'answered' END
         WHERE capture_question_id = $1`,
        [parseInt(askedQuestion.id, 10), answerJson]
      );

      if (selectedShadeId) {
        updatedStatus = "matched";
        const { inventoryItemId, status: savedStatus } = await saveScanMatch(client, locked, userId, {
          entityType: "shade",
          entityId: selectedShadeId,
          evidence: answerEvidence,
        }, placeId);

        await client.query(
          `UPDATE capture_session
           SET status = 'matched',
               top_confidence = 1,
               accepted_entity_type = 'shade',
               accepted_entity_id = $2,
               metadata = COALESCE(metadata, '{}'::jsonb)
                 || jsonb_build_object(
                      'answers',
                      COALESCE(metadata->'answers', '{}'::jsonb)
                        || jsonb_build_object($3::text, $4::jsonb)
                    )
                 || jsonb_build_object('inventoryItemId', $5::bigint),
               updated_at = now()
           WHERE capture_session_id = $1`,
          [session.id, selectedShadeId, askedQuestion.key, answerJson, inventoryItemId]
        );
        const recorded = await recordCaptureOutcome(client, {
          userId,
          captureId: session.captureId,
          outcome: captureOutcomeForStatus(savedStatus),
        });
        ended = recorded?.ended ?? null;

        await client.query(
          `UPDATE capture_question
           SET status = 'expired'
           WHERE capture_session_id = $1
             AND status = 'open'`,
          [session.id]
        );
        return;
      }

      await client.query(
        `UPDATE capture_session
         SET status = 'processing',
             metadata = COALESCE(metadata, '{}'::jsonb)
               || jsonb_build_object(
                    'answers',
                    COALESCE(metadata->'answers', '{}'::jsonb)
                      || jsonb_build_object($2::text, $3::jsonb)
                  ),
             updated_at = now()
         WHERE capture_session_id = $1`,
        [session.id, askedQuestion.key, answerJson]
      );
    });
    reportScanEnded(ended);
    if ((updatedStatus as CaptureStatus) === "matched") {
      // Rapid Add added a bottle: drop the caller's polish list, that polish and the collection stats caches.
      await invalidatePolishCachesForUser(userId, selectedShadeId ? [selectedShadeId] : []);
      await releaseSessionFrames(context, session, userId);
    }

    // Re-resolve after non-selection answers (e.g., brand_shade free-text)
    if (searchAgain) {
      const refreshedSession = await getCaptureSession(captureId, userId);
      if (refreshedSession && refreshedSession.status === "processing") {
        const reResolveRunId = randomUUID();
        const reResolveStartedAt = new Date().toISOString();
        const outcome = await resolveCaptureSession(refreshedSession, userId);
        const scan = { captureId: refreshedSession.captureId, readStatus: refreshedSession.status };
        const metadataPatch = withFinalizeAuditPatch(
          refreshedSession.metadata,
          keepPhotoVerdict(refreshedSession.metadata, outcome.metadataPatch),
          outcome.status,
          reResolveRunId,
          reResolveStartedAt
        );

        trackEvent("capture.re_resolved", {
          captureId: refreshedSession.captureId,
          outcome: outcome.status,
          confidence: outcome.confidence,
          trigger: askedQuestion.key,
          runId: reResolveRunId,
        });

        if (outcome.status === "matched") {
          let endedByAnswer: EndedCaptureSession | null = null;
          let shadeIds = savedShadeIds(outcome);
          const result = await writeScanResult(scan, userId, async (client, locked) => {
            const saved = await saveScanMatch(client, locked, userId, outcome, placeId);
            const { inventoryItemId, status: savedStatus } = saved;
            if (saved.shadeId !== null) shadeIds = [saved.shadeId];
            await client.query(
              `UPDATE capture_question SET status = 'expired' WHERE capture_session_id = $1 AND status = 'open'`,
              [refreshedSession.id]
            );
            await client.query(
              `UPDATE capture_session
               SET status = 'matched',
                   top_confidence = $2,
                   accepted_entity_type = $3,
                   accepted_entity_id = $4,
                   metadata = COALESCE(metadata, '{}'::jsonb) || $5::jsonb || jsonb_build_object('inventoryItemId', $6::bigint),
                   updated_at = now()
               WHERE capture_session_id = $1`,
              [refreshedSession.id, outcome.confidence, outcome.entityType, outcome.entityId, metadataPatch, inventoryItemId]
            );
            const recorded = await recordCaptureOutcome(client, {
              userId,
              captureId: refreshedSession.captureId,
              outcome: captureOutcomeForStatus(savedStatus),
            });
            endedByAnswer = recorded?.ended ?? null;
          });
          updatedStatus = result.written ? "matched" : result.status;
          reportScanEnded(endedByAnswer);
          // Rapid Add added a bottle: drop the caller's polish list, that polish and the collection stats caches.
          await invalidatePolishCachesForUser(userId, shadeIds);
        } else if (outcome.status === "needs_question") {
          const result = await writeScanResult(scan, userId, async (client) => {
            await client.query(
              `UPDATE capture_question SET status = 'expired' WHERE capture_session_id = $1 AND status = 'open'`,
              [refreshedSession.id]
            );
            await client.query(
              `UPDATE capture_session
               SET status = 'needs_question', top_confidence = $2, metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb, updated_at = now()
               WHERE capture_session_id = $1`,
              [refreshedSession.id, outcome.confidence, metadataPatch]
            );
            await client.query(
              `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type, options_json, status)
               VALUES ($1, $2, $3, $4, $5::jsonb, 'open')`,
              [refreshedSession.id, outcome.question.key, outcome.question.prompt, outcome.question.type, serializeQuestionOptions(outcome.question.options)]
            );
          });
          updatedStatus = result.written ? "needs_question" : result.status;
        } else {
          const result = await writeScanResult(scan, userId, async (client) => {
            await client.query(
              `UPDATE capture_question SET status = 'expired' WHERE capture_session_id = $1 AND status = 'open'`,
              [refreshedSession.id]
            );
            await client.query(
              `UPDATE capture_session
               SET status = 'unmatched', top_confidence = $2, metadata = COALESCE(metadata, '{}'::jsonb) || $3::jsonb, updated_at = now()
               WHERE capture_session_id = $1`,
              [refreshedSession.id, outcome.confidence, metadataPatch]
            );
          });
          updatedStatus = result.written ? "unmatched" : result.status;
        }
        if (isTerminalCaptureStatus(updatedStatus)) await releaseSessionFrames(context, refreshedSession, userId);
      } else if (refreshedSession) {
        // Another request finished the scan between the answer and here.
        updatedStatus = refreshedSession.status;
      }
    }

    const nextQuestion = await getOpenQuestion(session.id);
    const response: CaptureAnswerResponse = {
      captureId: session.captureId,
      status: updatedStatus,
      question: toCaptureQuestion(nextQuestion),
    };

    return { status: 200, jsonBody: response };
  } catch (error: any) {
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    if (error instanceof CaptureShadeNotFoundError) {
      return { status: 404, jsonBody: { error: "Shade not found" } };
    }
    const placeAnswer = storagePlaceAnswer(error);
    if (placeAnswer) return placeAnswer;
    return internalServerError(context, error, "Failed to answer capture question", "capture.answer");
  }
}

app.http("capture-start", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/start",
  handler: withCors(withAuth(startCapture)),
});

app.http("capture-frame", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/frame",
  handler: withCors(withAuth(addCaptureFrame)),
});

app.http("capture-finalize", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/finalize",
  handler: withCors(withAuth(finalizeCapture)),
});

// Check-only matching: a separate read-only route rather than a finalize flag, so the
// mutating state machine in finalize stays untouched (see checkCapture).
app.http("capture-check", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/check",
  handler: withCors(withAuth(checkCapture)),
});

app.http("capture-dismiss", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/dismiss",
  handler: withCors(withAuth(dismissCapture)),
});

app.http("capture-status", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/status",
  handler: withCors(withAuth(getCaptureStatus)),
});

app.http("capture-answer", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/answer",
  handler: withCors(withAuth(answerCaptureQuestion)),
});
