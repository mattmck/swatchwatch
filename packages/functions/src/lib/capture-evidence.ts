import {
  BottleSurface,
  CaptureBrandConflict,
  CaptureBrandRef,
  CaptureFrameType,
  CaptureQuestion,
  CaptureReadField,
  CaptureReadSummary,
  CaptureSuggestedShade,
  normalizeMatchText,
  parseBottleSurface,
} from "swatchwatch-shared";
import { normalizeGtin } from "./barcodes";
import { nameLocation, parseGuideRegion, parseNormalizedBox } from "./frame-region";

export interface CaptureFrameEvidenceRow {
  frameId?: string;
  frameType: CaptureFrameType;
  quality: Record<string, unknown> | null;
  createdAt?: string;
}

/** One shade name a frame carried (never a front frame's), kept for the create card's prefill. */
export interface CaptureNameRead {
  text: string;
  /** The surface of the frame; null for a frame outside the bottle flow. */
  surface: BottleSurface | null;
  /** False when the pipeline read the name only in part. */
  complete: boolean;
}

/** The OCR text lines of one bottom or box photo (`quality.ai.ocrLines`), a second source of the shade name (#584). */
export interface CaptureOcrRead {
  surface: BottleSurface;
  /** In reading order; a line outside the client's outline is "", so its neighbours are not adjacent. */
  lines: string[];
  /** The sticker read of the same photo found its name off the held bottle, so the text may be another bottle's. */
  offBottle: boolean;
}

export interface CaptureEvidence {
  /** The barcode read or scanned; absent too when the photos carry different ones (`barcodesDisagree`). */
  gtin?: string;
  /** Decoder format of `gtin` (`ean_13`, `upc_e`, …) when the client reported one. */
  gtinFormat?: string;
  brand?: string;
  shadeName?: string;
  finish?: string;
  /** `hint` when `brand` came from metadata (the user's hint or an answer), `read` when from a frame. */
  brandSource?: "hint" | "read";
  /**
   * Newest frame brand, kept even when a hint wins `brand` (the brand-conflict rule compares
   * them). `source` is the frame's `FrameExtraction.source`: only a `request_quality` (client-sent)
   * brand counts as typed; a `pipeline` one was read off the bottle. `confidence` is 0 when unscored.
   */
  brandRead?: { text: string; confidence: number; source: FrameExtraction["source"] };
  /** Brands the pipeline read off older photos that `brandRead` does not say (#796); absent when there is none. */
  olderBrandReads?: Array<{ text: string; confidence: number }>;
  /** Shade name the model picked from a closed list of catalog names, verified by the printed name. */
  shadeNameListed?: string;
  /** A closed-list pick the printed name did not verify: a candidate, never a match on its own. */
  shadeNamePick?: string;
  /** True when the frame that supplied `shadeName` read it only in part (cut off or covered). */
  shadeNameIncomplete?: boolean;
  /** True when `shadeName` is the user's own text (an answer or the session's metadata), not a frame's. */
  shadeNameTyped?: boolean;
  /**
   * Every shade name a non-front frame carried, in the order the frames were given (the capture
   * handler passes them newest first); absent when none did. Matching uses `shadeName` only; the
   * create card's prefill picks among these (`suggestShadeName`, #569).
   */
  nameReads?: CaptureNameRead[];
  /** OCR text of the bottom and box photos, in the order the frames were given; absent when there is none. */
  ocrReads?: CaptureOcrRead[];
  /** The shade name the pipeline read off a front frame: never `shadeName`, a candidate or a contradiction only. */
  frontShadeName?: string;
  /** True when the pipeline marked `frontShadeName` as read only in part. */
  frontShadeNameIncomplete?: boolean;
  /** Glass color read from a frame the pipeline marked `extracted.source === "glass"`; never client-supplied. */
  glassHex?: string;
  glassHexConfidence?: number;
  /** True when no model pick stands behind `glassHex` (the call failed, declined or picked the hand): a rule's guess confirms nothing (#758, #793). */
  glassHexGuessed?: true;
  /**
   * Reads that failed and with them a check on the name (#758): `name_ocr` the OCR of the photo the
   * name was read from, `name_sticker` its sticker read (#793), `front` every read of the front.
   * Absent when all completed.
   */
  failedChecks?: Array<"name_ocr" | "name_sticker" | "front">;
  /** Frames per photographed surface (`quality.surface`); unknown surfaces are not counted. */
  surfaces: Partial<Record<BottleSurface, number>>;
  /** Surfaces the user chose to skip (`metadata.bottle.skipped`). */
  skippedSurfaces: BottleSurface[];
}

export interface FrameExtraction {
  gtin?: string;
  gtinFormat?: string;
  brand?: string;
  /** Confidence of the frame-read `brand`; absent for client-supplied evidence. */
  brandConfidence?: number;
  shadeName?: string;
  shadeNameListed?: string;
  shadeNamePick?: string;
  /** False when the pipeline read the shade name only in part (`extracted.shadeNameComplete`). */
  shadeNameComplete?: boolean;
  finish?: string;
  /** Only set from `extracted.hex` when `extracted.source === "glass"`. */
  hex?: string;
  hexConfidence?: number;
  source: "pipeline" | "request_quality";
}

export type FrameExtractionSource = FrameExtraction["source"] | "none";

export interface CaptureMatchCandidate {
  entityType: "shade" | "sku";
  entityId: number;
  /** Shade the entity resolves to (the shade itself, or a SKU's shade_id). */
  shadeId: number | null;
  display: string;
  confidence: number;
  /** Catalog brand of the shade; set by the bottle resolver only. */
  brandId?: number;
  /** OKLAB distance from the glass photo's hex to the shade's display hex; set by the bottle resolver only. */
  colorDistance?: number | null;
}

export interface CaptureQuestionSpec {
  key: string;
  prompt: string;
  type: CaptureQuestion["type"];
  options?: string[];
}

/** How a barcode match was found: catalog `barcode` row, the caller's learned barcode, or a connector product's GTIN. */
export type BarcodeMatchVia = "catalog" | "user" | "external_product";

/** Brand-first resolver details, set only by the bottle resolver. */
export interface ResolverDecisionBottle {
  brand: CaptureBrandRef | null;
  suggestedShade?: CaptureSuggestedShade;
  brandConflict?: CaptureBrandConflict;
  /** The strong name rule a match rests on; absent for any other match and for every non-match. */
  exactName?: "exact" | "alias" | "ocr_exact";
  tie: boolean;
  modelCalls: number;
}

// `candidates` is what the resolver considered, ranked; finalize ignores it, check reports it.
// `barcodeVia` is set when the scanned GTIN matched; `evidence` is what the resolver matched on.
export type ResolverDecision = (
  | {
      status: "matched";
      confidence: number;
      entityType: "shade" | "sku";
      entityId: number;
      candidates: CaptureMatchCandidate[];
      metadataPatch: Record<string, unknown>;
    }
  | {
      status: "needs_question";
      confidence: number;
      question: CaptureQuestionSpec;
      candidates: CaptureMatchCandidate[];
      metadataPatch: Record<string, unknown>;
    }
  | {
      status: "unmatched";
      confidence: number;
      candidates: CaptureMatchCandidate[];
      metadataPatch: Record<string, unknown>;
    }
) & { barcodeVia?: BarcodeMatchVia; bottle?: ResolverDecisionBottle };

export type ResolverOutcome = ResolverDecision & { evidence: CaptureEvidence };

export function toRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return value as Record<string, unknown>;
}

export function getStringField(
  source: Record<string, unknown> | null | undefined,
  ...keys: string[]
): string | undefined {
  if (!source) return undefined;

  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return undefined;
}

function getNumberField(source: Record<string, unknown>, key: string): number | undefined {
  const value = source[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

export function extractFrameEvidence(quality: Record<string, unknown> | null): FrameExtraction | null {
  if (!quality) {
    return null;
  }

  const extracted = toRecord(quality.extracted);
  const glassHex = extracted.source === "glass" ? getStringField(extracted, "hex") : undefined;
  const extractedEvidence = {
    gtin: getStringField(extracted, "gtin", "upc", "ean"),
    gtinFormat: getStringField(extracted, "gtinFormat", "barcodeFormat"),
    brand: getStringField(extracted, "brand"),
    shadeName: getStringField(extracted, "shadeName", "name"),
    finish: getStringField(extracted, "finish"),
    shadeNameListed: getStringField(extracted, "shadeNameListed"),
    shadeNamePick: getStringField(extracted, "shadeNamePick"),
    hex: glassHex,
  };
  if (
    extractedEvidence.gtin
    || extractedEvidence.brand
    || extractedEvidence.shadeName
    || extractedEvidence.finish
    || extractedEvidence.shadeNameListed
    || extractedEvidence.shadeNamePick
    || extractedEvidence.hex
  ) {
    // A barcode the device decoded on a photo the pipeline also read (a bottle's bottom with its
    // sticker in view) is still evidence; a code the pipeline read itself wins.
    if (!extractedEvidence.gtin) {
      extractedEvidence.gtin = getStringField(quality, "gtin", "upc", "ean");
      extractedEvidence.gtinFormat = extractedEvidence.gtin
        ? getStringField(quality, "barcodeFormat", "gtinFormat")
        : undefined;
    }
    return {
      ...extractedEvidence,
      brandConfidence: getNumberField(extracted, "brandConfidence"),
      ...(extracted.shadeNameComplete === false ? { shadeNameComplete: false } : {}),
      hexConfidence: glassHex ? getNumberField(extracted, "hexConfidence") : undefined,
      // Ingest stores a client-sent frame's evidence under `extracted` with its source; the
      // client's own `extracted.source` is stripped on ingest, so only the server writes it.
      source: extracted.source === "request_quality" ? "request_quality" : "pipeline",
    };
  }

  const legacyEvidence = {
    gtin: getStringField(quality, "gtin", "upc", "ean"),
    gtinFormat: getStringField(quality, "barcodeFormat", "gtinFormat"),
    brand: getStringField(quality, "brand"),
    shadeName: getStringField(quality, "shadeName", "name"),
    finish: getStringField(quality, "finish"),
  };
  if (
    legacyEvidence.gtin
    || legacyEvidence.brand
    || legacyEvidence.shadeName
    || legacyEvidence.finish
  ) {
    return {
      ...legacyEvidence,
      source: "request_quality",
    };
  }

  return null;
}

/**
 * Whether the session's barcodes name different products (#794): one of them is another bottle's, and
 * a barcode matches without any other check. Only full-length codes with a right check digit count; a
 * misread or an 8-digit lot number says nothing against a good code.
 */
function barcodesDisagree(metadata: Record<string, unknown> | null, frames: readonly CaptureFrameEvidenceRow[]): boolean {
  const codes = new Set<string>();
  for (const source of [metadata, ...frames.flatMap(({ quality }) => [quality, toRecord(quality?.extracted)])]) {
    const code = normalizeGtin(getStringField(source, "gtin", "upc", "ean"), getStringField(source, "barcodeFormat", "gtinFormat"));
    if (code?.checkDigitValid && code.gtin.length >= 13) codes.add(code.gtin);
  }
  return codes.size > 1;
}

/**
 * Whether a frame of `surface` may supply the shade name. The front is photographed for the
 * brand: its text is the brand, a collection or a tagline, and a closed-set pick off it is a
 * guess, so a name read there would match the bottle before the bottom sticker is seen.
 */
export function surfaceReadsShadeName(surface: BottleSurface | null): boolean {
  return surface !== "front";
}

/** The stored OCR lines of a frame, each with whether its box lies outside the outline the client sent. */
function outlineLines(quality: Record<string, unknown>): Array<{ text: string; outside: boolean }> | null {
  const ai = toRecord(quality.ai);
  if (!Array.isArray(ai.ocrLines)) return null;
  const guideRegion = parseGuideRegion(quality.guideRegion);
  return ai.ocrLines.map(toRecord).map((line) => ({
    text: getStringField(line, "text") ?? "",
    outside: nameLocation({ bottleBox: null, nameBox: parseNormalizedBox(line.box), guideRegion }) === "off_guide",
  }));
}

/** Most lines a printed name is spread over ("The Right Way / Isn't / the Only Way"). */
const MAX_NAME_LINES = 4;

/**
 * Whether the frame's name stands only in text outside the client's outline (#795): a neighbouring
 * bottle's. The sticker read and the OCR lines leave such a name out themselves, the text parse reads
 * the whole photo. A name no line spells is left alone.
 */
function nameOutsideOutline(quality: Record<string, unknown>, name: string): boolean {
  const lines = outlineLines(quality);
  const key = normalizeMatchText(name);
  if (!lines || key.length < 3 || !lines.some((line) => line.outside)) return false;
  const spells = (texts: string[]) =>
    texts.some((_, start) => normalizeMatchText(texts.slice(start, start + MAX_NAME_LINES).join(" ")).includes(key));
  const runs = (keep: (line: { outside: boolean }) => boolean) => {
    // A line left out separates its neighbours, so they are never joined into a name.
    const found: string[][] = [[]];
    for (const line of lines) keep(line) ? found[found.length - 1].push(line.text) : found.push([]);
    return found;
  };
  return !runs((line) => !line.outside).some(spells) && runs(() => true).some(spells);
}

/**
 * The OCR lines a bottom or box frame offers as name evidence (`quality.ai.ocrLines`, written by
 * the server only), or null. `ocrRawText` is no substitute: its line breaks separate paragraphs,
 * so a name comes with the text printed under it. A line whose box lies outside the outline the
 * client sent is blanked, by the rule the sticker read's name follows (`nameLocation`).
 */
export function ocrReadFromFrame(quality: Record<string, unknown>, surface: BottleSurface | null): CaptureOcrRead | null {
  if (surface !== "bottom" && surface !== "box") return null;
  const ai = toRecord(quality.ai);
  const lines = outlineLines(quality)?.map((line) => (line.outside ? "" : line.text));
  if (!lines) return null;
  if (lines.every((text) => text === "")) return null;
  const location = toRecord(ai.sticker).nameLocation;
  return { surface, lines, offBottle: location === "off_bottle" || location === "off_guide" };
}

/** Whether the frame's OCR ran out of time or failed (`quality.ai.ocrFailed`, written by the server only). */
function ocrFailed(quality: Record<string, unknown>): boolean {
  return toRecord(quality.ai).ocrFailed === true;
}

/** Whether the sticker read was asked and did not answer; one that was not needed or not configured made no call. */
function stickerFailed(quality: Record<string, unknown>): boolean {
  const sticker = toRecord(toRecord(quality.ai).sticker);
  return typeof sticker.modelCalls === "number" && sticker.modelCalls > 0 && typeof sticker.confidence !== "number";
}

/**
 * Whether nothing read the frame's text although something tried: neither the sticker read nor the
 * text parse answered, and OCR failed, OCR found text to parse, or the sticker read was asked.
 */
function labelUnread(quality: Record<string, unknown>): boolean {
  const ai = toRecord(quality.ai);
  const answered =
    typeof toRecord(ai.sticker).confidence === "number" ||
    typeof ai.llmConfidence === "number" ||
    typeof ai.llmDeployment === "string";
  return !answered && (ocrFailed(quality) || getStringField(ai, "ocrRawText") !== undefined || stickerFailed(quality));
}

export function collectCaptureEvidence(
  metadata: Record<string, unknown> | null,
  frames: CaptureFrameEvidenceRow[]
): CaptureEvidence {
  const answers = (metadata?.answers as Record<string, unknown> | undefined) ?? {};
  const brandFromAnswers =
    getStringField(answers.brand_shade as Record<string, unknown>, "brand")
    || getStringField(answers, "brand");
  const shadeFromAnswers =
    getStringField(answers.brand_shade as Record<string, unknown>, "shadeName", "name")
    || getStringField(answers, "shadeName", "name");
  const finishFromAnswers =
    getStringField(answers.brand_shade as Record<string, unknown>, "finish")
    || getStringField(answers, "finish");

  const brandFromMetadata = brandFromAnswers || getStringField(metadata, "brand");
  const skipped = toRecord(metadata?.bottle).skipped;
  const skippedSurfaces: BottleSurface[] = [];
  if (Array.isArray(skipped)) {
    for (const value of skipped) {
      const surface = parseBottleSurface(value);
      if (surface && !skippedSurfaces.includes(surface)) skippedSurfaces.push(surface);
    }
  }

  const evidence: CaptureEvidence = {
    gtin: getStringField(metadata, "gtin"),
    gtinFormat: getStringField(metadata, "barcodeFormat", "gtinFormat"),
    brand: brandFromMetadata,
    brandSource: brandFromMetadata ? "hint" : undefined,
    shadeName: shadeFromAnswers || getStringField(metadata, "shadeName", "name"),
    finish: finishFromAnswers || getStringField(metadata, "finish"),
    surfaces: {},
    skippedSurfaces,
  };
  if (evidence.shadeName) evidence.shadeNameTyped = true;
  let nameOcrFailed = false;
  let nameStickerFailed = false;
  const stickers = { answered: 0, failed: 0 };
  const fronts = { read: 0, unread: 0 };

  for (const frame of frames) {
    const quality = frame.quality;
    if (!quality) continue;

    const surface = parseBottleSurface(quality.surface);
    if (surface) {
      evidence.surfaces[surface] = (evidence.surfaces[surface] ?? 0) + 1;
    }

    if (surface === "front") fronts[labelUnread(quality) ? "unread" : "read"] += 1;
    else if (stickerFailed(quality)) stickers.failed += 1;
    else if (typeof toRecord(toRecord(quality.ai).sticker).confidence === "number") stickers.answered += 1;

    const ocrRead = ocrReadFromFrame(quality, surface);
    if (ocrRead) (evidence.ocrReads ??= []).push(ocrRead);

    const extracted = extractFrameEvidence(quality);
    if (!extracted) {
      continue;
    }
    if (extracted.source === "pipeline" && extracted.shadeName && nameOutsideOutline(quality, extracted.shadeName)) {
      extracted.shadeName = undefined;
    }

    if (!evidence.gtin && extracted.gtin) {
      evidence.gtin = extracted.gtin;
      evidence.gtinFormat = extracted.gtinFormat;
    }
    if (!evidence.brand) {
      evidence.brand = extracted.brand;
      if (extracted.brand) evidence.brandSource = "read";
    }
    if (!evidence.brandRead && extracted.brand) {
      evidence.brandRead = { text: extracted.brand, confidence: extracted.brandConfidence ?? 0, source: extracted.source };
    } else if (
      extracted.brand && evidence.brandRead && extracted.source === "pipeline" &&
      normalizeMatchText(extracted.brand) !== normalizeMatchText(evidence.brandRead.text)
    ) {
      (evidence.olderBrandReads ??= []).push({ text: extracted.brand, confidence: extracted.brandConfidence ?? 0 });
    }
    if (surfaceReadsShadeName(surface)) {
      if (extracted.shadeName) {
        (evidence.nameReads ??= []).push({
          text: extracted.shadeName,
          surface,
          complete: extracted.shadeNameComplete !== false,
        });
      }
      const givesName =
        (!evidence.shadeName && extracted.shadeName) || (!evidence.shadeNameListed && extracted.shadeNameListed);
      if (givesName && extracted.source === "pipeline" && ocrFailed(quality)) nameOcrFailed = true;
      if (givesName && extracted.source === "pipeline" && stickerFailed(quality)) nameStickerFailed = true;
      if (!evidence.shadeName && extracted.shadeName) {
        evidence.shadeName = extracted.shadeName;
        if (extracted.shadeNameComplete === false) evidence.shadeNameIncomplete = true;
      }
      if (!evidence.shadeNameListed) {
        evidence.shadeNameListed = extracted.shadeNameListed;
      }
      if (!evidence.shadeNamePick && extracted.shadeNamePick) {
        evidence.shadeNamePick = extracted.shadeNamePick;
      }
    } else if (!evidence.frontShadeName && extracted.shadeName && extracted.source === "pipeline") {
      evidence.frontShadeName = extracted.shadeName;
      if (extracted.shadeNameComplete === false) evidence.frontShadeNameIncomplete = true;
    }
    if (!evidence.finish) {
      evidence.finish = extracted.finish;
    }
    if (!evidence.glassHex && extracted.hex) {
      evidence.glassHex = extracted.hex;
      evidence.glassHexConfidence = extracted.hexConfidence;
      // The audit has a reason exactly when the model's pick was not used (`measureGlassHex`).
      if (getStringField(toRecord(toRecord(quality.ai).glass), "reason")) evidence.glassHexGuessed = true;
    }
  }

  // Without a name read, a name can still come from the OCR lines or the front, unchecked by any sticker read.
  if (!evidence.shadeName && !evidence.shadeNameListed && stickers.failed > 0 && stickers.answered === 0) nameStickerFailed = true;

  const failedChecks: NonNullable<CaptureEvidence["failedChecks"]> = [
    ...(nameOcrFailed ? (["name_ocr"] as const) : []),
    ...(nameStickerFailed ? (["name_sticker"] as const) : []),
    ...(fronts.unread > 0 && fronts.read === 0 ? (["front"] as const) : []),
  ];
  if (failedChecks.length > 0) evidence.failedChecks = failedChecks;

  if (evidence.gtin && barcodesDisagree(metadata, frames)) {
    evidence.gtin = undefined;
    evidence.gtinFormat = undefined;
  }

  return evidence;
}

/**
 * What the session has read so far, for the camera screen (`readSoFar` on frame / skip / check
 * responses). `brand` is the brand the resolver settled on when it ran, else the raw brand text;
 * a typed brand (hint, answer or client-sent text) is `hint`, a brand read off the bottle `read`.
 * `newFields` lists what `after` has that `before` lacked (empty without `before`).
 */
export function summarizeCaptureRead(
  after: CaptureEvidence,
  resolvedBrand: CaptureBrandRef | null,
  before?: CaptureEvidence
): CaptureReadSummary {
  let brand: CaptureReadSummary["brand"] = null;
  if (resolvedBrand) {
    brand = { name: resolvedBrand.name, source: resolvedBrand.source, catalogMatch: resolvedBrand.brandId !== null };
  } else if (after.brand) {
    const typed = after.brandSource === "hint" || after.brandRead?.source === "request_quality";
    brand = { name: after.brand, source: typed ? "hint" : "read", catalogMatch: false };
  }

  const newFields: CaptureReadField[] = [];
  if (before) {
    if (!before.gtin && after.gtin) newFields.push("gtin");
    if (!before.brand && after.brand) newFields.push("brand");
    if (!(before.shadeName || before.shadeNameListed) && (after.shadeName || after.shadeNameListed)) {
      newFields.push("shadeName");
    }
    if (!before.glassHex && after.glassHex) newFields.push("hex");
    if (!before.finish && after.finish) newFields.push("finish");
  }

  return {
    gtin: after.gtin ?? null,
    brand,
    shadeName: after.shadeName ?? null,
    shadeNameListed: after.shadeNameListed ?? null,
    hex: after.glassHex ?? null,
    finish: after.finish ?? null,
    newFields,
  };
}
