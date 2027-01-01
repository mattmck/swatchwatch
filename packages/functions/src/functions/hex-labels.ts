import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { PoolClient } from "pg";
import {
  EXTRA_COLOR_MIN_DISTANCE,
  HEX_LABEL_SAMPLE_SIZES,
  MEDIUM_CONFIDENCE_MAX_DISTANCE,
  THERMAL_FINISH,
  areTwoColors,
  isThermal,
  isThermalState,
  normalizeHexColor,
  resolveProductCategory,
  THERMAL_LABEL_STATES,
  type HexLabel,
  type HexLabelDeleteResponse,
  type HexLabelExtraColor,
  type HexLabelImage,
  type HexLabelPromoteResponse,
  type HexLabelQueueItem,
  type HexLabelQueueResponse,
  type HexLabelSampleMethod,
  type HexLabelSamplePoint,
  type HexLabelSaveResponse,
  type HexLabelVendorText,
  type ShadeExtraColor,
  type ThermalCheckRequest,
  type ThermalColorsResponse,
  type ThermalLabelItem,
  type ThermalLabelListResponse,
  type ThermalLabelState,
  type VendorHexSource,
} from "swatchwatch-shared";
import { query, transaction } from "../lib/db";
import { withAdmin } from "../lib/auth";
import { withCors } from "../lib/http";
import { internalServerError } from "../lib/errors";
import { readExtraColor, shadeExtraColorSql } from "../lib/extra-color";
import { RequestBodyError, readJsonObject } from "../lib/request-body";
import { isCatalogStorageUrl } from "../lib/blob-storage";
import { toImageProxyUrl } from "../lib/image-proxy";
import { readProductText } from "../lib/product-text";
import { sourceKindRankSql } from "../lib/source-settings";
import { trackEvent, trackException } from "../lib/telemetry";
import { oklabDistanceSql } from "../lib/near-hex";
import { removeThermalColor, saveThermalColors, undoThermalColors, type ThermalStep } from "../lib/thermal-colors";
import {
  demoteManualLabel,
  demoteShadeVendorHex,
  promoteManualLabel,
  type PromotionResult,
  VENDOR_HEX_SOURCE_MANUAL_LABEL,
} from "../lib/vendor-hex";

/**
 * Admin Hex Labeling tool: hand-picked ground-truth hexes for the hex-detection eval.
 *
 * An admin samples the polish colour from one of a shade's catalog product images (canvas
 * eyedropper in the web admin console). Labels are `color_training_sample` rows with
 * `source_type = 'manual'` (one per shade, migration 20261017170047543_hex-ground-truth-labels)
 * and are exported by `npm run eval:hex:populate` as `manual` ground-truth cases.
 * Saving or deleting a label never writes `shade.vendor_hex` / `shade.detected_hex`; only the
 * explicit, per-label promote action does (#321, decision D12, `lib/vendor-hex.ts`): it copies an
 * approved label's hex to `vendor_hex` with `vendor_hex_source = 'manual_label'`, which ingestion
 * never overwrites. Deleting a promoted label keeps the promoted hex (the FK is ON DELETE SET NULL).
 *
 * All routes are admin-only (`withAdmin`); every statement is parameterized.
 */

export const HEX_LABEL_DEFAULT_PAGE_SIZE = 20;
export const HEX_LABEL_MAX_PAGE_SIZE = 100;
export const HEX_LABEL_MAX_NOTE_LENGTH = 1000;
const HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;
const ID_PATTERN = /^\d+$/;
const SAMPLE_METHODS: ReadonlySet<HexLabelSampleMethod> = new Set(["canvas", "eyedropper", "manual"]);
const SAMPLE_SIZES: ReadonlySet<number> = new Set(HEX_LABEL_SAMPLE_SIZES);
/** Upper bound for a recorded natural image dimension (sanity check, not a resize limit). */
const MAX_IMAGE_DIMENSION = 20000;
const TOO_CLOSE = "The two colors are almost the same. Pick the polish in its other state, cold or warm.";

// ── Validation (pure) ───────────────────────────────────────────────────────

/** Positive safe-integer id from a digits-only string/number, or null. */
export function parseId(value: unknown): number | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  if (!ID_PATTERN.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** `#RRGGBB` (uppercased) or null. Strict: no 3-digit shorthand, `#` required. */
export function parseLabelHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return HEX_PATTERN.test(trimmed) ? trimmed.toUpperCase() : null;
}

export interface ParsedHexLabelRequest {
  shadeId: number;
  hex: string | null;
  imageId: number | null;
  unreliable: boolean;
  note: string | null;
  method: HexLabelSampleMethod | null;
  samplePoint: HexLabelSamplePoint | null;
  /** Null takes the second color away; undefined keeps the one the label has. */
  extraColor: HexLabelExtraColor | null | undefined;
}

export type HexLabelRequestParseResult = { ok: true; value: ParsedHexLabelRequest } | { ok: false; error: string };

function isUnitInterval(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isDimension(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_IMAGE_DIMENSION;
}

type ParsedPick = Pick<ParsedHexLabelRequest, "imageId" | "method" | "samplePoint">;

/** Where a color was picked: the same three optional fields for either color of a label. Pure. */
function parsePick(raw: Record<string, unknown>): ({ ok: true } & ParsedPick) | { ok: false; error: string } {
  let imageId: number | null = null;
  if (raw.imageId !== undefined && raw.imageId !== null && raw.imageId !== "") {
    imageId = parseId(raw.imageId);
    if (imageId === null) return { ok: false, error: "imageId must be a positive integer id" };
  }

  let method: HexLabelSampleMethod | null = null;
  if (raw.method !== undefined && raw.method !== null) {
    if (typeof raw.method !== "string" || !SAMPLE_METHODS.has(raw.method as HexLabelSampleMethod)) {
      return { ok: false, error: "method must be one of canvas, eyedropper, manual" };
    }
    method = raw.method as HexLabelSampleMethod;
  }

  let samplePoint: HexLabelSamplePoint | null = null;
  if (raw.samplePoint !== undefined && raw.samplePoint !== null) {
    const point = raw.samplePoint as Record<string, unknown>;
    if (
      typeof point !== "object" ||
      Array.isArray(point) ||
      !isUnitInterval(point.x) ||
      !isUnitInterval(point.y) ||
      typeof point.size !== "number" ||
      !SAMPLE_SIZES.has(point.size) ||
      !isDimension(point.imageWidth) ||
      !isDimension(point.imageHeight)
    ) {
      return {
        ok: false,
        error: `samplePoint must be {x, y in 0..1, size in ${HEX_LABEL_SAMPLE_SIZES.join("/")}, imageWidth, imageHeight}`,
      };
    }
    if (imageId === null) return { ok: false, error: "samplePoint requires imageId" };
    samplePoint = {
      x: point.x,
      y: point.y,
      size: point.size,
      imageWidth: point.imageWidth,
      imageHeight: point.imageHeight,
    };
  }

  return { ok: true, imageId, method, samplePoint };
}

/** The second color of a thermal; refused when it is too close to the first to be a second color. Pure. */
function parseExtraColor(
  value: unknown,
  first: string | null
): { ok: true; value: HexLabelExtraColor } | { ok: false; error: string } {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "extraColor must be an object or null" };
  }
  const raw = value as Record<string, unknown>;
  const hex = parseLabelHex(raw.hex);
  if (!hex) return { ok: false, error: "extraColor.hex must be a #RRGGBB colour" };
  if (!isThermalState(raw.role)) return { ok: false, error: "extraColor.role must be cold or warm" };
  if (!first) return { ok: false, error: "extraColor needs hex, the first colour" };
  if (!areTwoColors(first, hex)) return { ok: false, error: TOO_CLOSE };
  const pick = parsePick(raw);
  if (!pick.ok) return { ok: false, error: `extraColor.${pick.error}` };
  return {
    ok: true,
    value: {
      hex,
      role: raw.role,
      imageId: pick.imageId === null ? null : String(pick.imageId),
      method: pick.method,
      samplePoint: pick.samplePoint,
    },
  };
}

/** Validate a `POST /api/hex-labels-admin/labels` body. Pure. */
export function parseHexLabelRequest(body: unknown): HexLabelRequestParseResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }
  const raw = body as Record<string, unknown>;

  const shadeId = parseId(raw.shadeId);
  if (shadeId === null) return { ok: false, error: "shadeId must be a positive integer id" };

  if (raw.unreliable !== undefined && typeof raw.unreliable !== "boolean") {
    return { ok: false, error: "unreliable must be a boolean" };
  }
  const unreliable = raw.unreliable === true;

  let hex: string | null = null;
  if (raw.hex !== undefined && raw.hex !== null && raw.hex !== "") {
    hex = parseLabelHex(raw.hex);
    if (!hex) return { ok: false, error: "hex must be a #RRGGBB colour" };
  }
  if (!hex && !unreliable) {
    return { ok: false, error: "hex is required unless the images are flagged unreliable" };
  }

  let note: string | null = null;
  if (raw.note !== undefined && raw.note !== null) {
    if (typeof raw.note !== "string") return { ok: false, error: "note must be a string" };
    const trimmed = raw.note.trim();
    if (trimmed.length > HEX_LABEL_MAX_NOTE_LENGTH) {
      return { ok: false, error: `note must be at most ${HEX_LABEL_MAX_NOTE_LENGTH} characters` };
    }
    note = trimmed || null;
  }

  const pick = parsePick(raw);
  if (!pick.ok) return pick;
  const { imageId, method, samplePoint } = pick;

  let extraColor: HexLabelExtraColor | null | undefined;
  if (raw.extraColor === null || unreliable) {
    extraColor = null;
  } else if (raw.extraColor !== undefined) {
    const parsed = parseExtraColor(raw.extraColor, hex);
    if (!parsed.ok) return parsed;
    extraColor = parsed.value;
  }

  return { ok: true, value: { shadeId, hex, imageId, unreliable, note, method, samplePoint, extraColor } };
}

// ── Queue cursor (pure) ─────────────────────────────────────────────────────

/**
 * Keyset position in the queue order: labeled last (`l`), shades with images first (`i`),
 * worst vendor↔detected agreement first (`a`, the NUMERIC as text, exact; -1 when unknown), then
 * shade id.
 */
export interface HexLabelQueueCursor {
  l: 0 | 1;
  i: 0 | 1;
  a: string;
  s: string;
}

const AGREEMENT_RANK_PATTERN = /^-?\d{1,6}(\.\d{1,8})?$/;

export function encodeQueueCursor(cursor: HexLabelQueueCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

/** Decode a cursor; null when it is malformed (the route answers 400). */
export function decodeQueueCursor(value: string): HexLabelQueueCursor | null {
  if (!value || value.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    const { l, i, a, s } = parsed;
    if ((l !== 0 && l !== 1) || (i !== 0 && i !== 1)) return null;
    if (typeof a !== "string" || !AGREEMENT_RANK_PATTERN.test(a)) return null;
    if (typeof s !== "string" || parseId(s) === null) return null;
    return { l, i, a, s };
  } catch {
    return null;
  }
}

// ── Queue SQL (pure builder) ────────────────────────────────────────────────

export interface HexLabelQueueQueryOptions {
  brand: string | null;
  disagreeOnly: boolean;
  showLabeled: boolean;
  includeWithoutImages: boolean;
  cursor: HexLabelQueueCursor | null;
  /** Rows to fetch (page size + 1 to detect a next page). */
  limit: number;
}

/**
 * Catalog shades + their manual label + how many catalog images they have. `user_submitted`
 * shades are private to their creator and never queued; only `owner_type = 'source'` images
 * count (private user media is never shown to the labeler).
 */
const QUEUE_FROM = `
  FROM shade s
  JOIN brand b ON b.brand_id = s.brand_id
  LEFT JOIN color_training_sample lbl
    ON lbl.shade_id = s.shade_id
   AND lbl.source_type = 'manual'
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS image_count
    FROM swatch sw
    JOIN image_asset ia ON ia.image_id = sw.image_id_original
    WHERE sw.shade_id = s.shade_id
      AND ia.owner_type = 'source'
  ) img ON true`;

/** Columns of one queue item (shade, hexes, current manual label, sort ranks). Shared with the single-shade read. */
const QUEUE_COLUMNS = `
      s.shade_id                                    AS "shadeKey",
      s.shade_id::text                              AS "shadeId",
      COALESCE(b.name_canonical, '')                AS brand,
      COALESCE(s.shade_name_canonical, '')          AS name,
      COALESCE(s.finishes, ARRAY[]::text[])         AS finishes,
      NULLIF(s.finish, '')                          AS "legacyFinish",
      s.finishes_source                             AS "finishesSource",
      s.product_category                            AS "productCategory",
      s.product_category_source                     AS "productCategorySource",
      s.vendor_hex                                  AS "vendorHex",
      s.detected_hex                                AS "detectedHex",
      s.name_hex                                    AS "nameHex",
      s.hex_agreement::float8                       AS "hexAgreement",
      s.detected_hex_confidence::float8             AS "detectedHexConfidence",
      s.detected_hex_method                         AS "detectedHexMethod",
      s.vendor_hex_source                           AS "vendorHexSource",
      s.vendor_hex_label_id::text                   AS "vendorHexLabelId",
      s.vendor_hex_previous                         AS "vendorHexPrevious",
      ${shadeExtraColorSql("s.shade_id")}           AS "extraColor",
      lbl.training_sample_id::text                  AS "labelId",
      lbl.hex                                       AS "labelHex",
      lbl.training_status                           AS "labelStatus",
      lbl.image_id::text                            AS "labelImageId",
      lbl.notes                                     AS "labelNote",
      lbl.label_meta                                AS "labelMeta",
      lbl.labeled_by_user_id::text                  AS "labelUserId",
      lbl.updated_at                                AS "labelAt",
      (lbl.training_sample_id IS NOT NULL)::int     AS "labeledRank",
      (img.image_count > 0)::int                    AS "imageRank",
      COALESCE(s.hex_agreement, -1)                 AS "agreementRank"`;

/** Queue order; must match the keyset predicate in `buildQueueQueries`. */
export const HEX_LABEL_QUEUE_ORDER = `q."labeledRank" ASC, q."imageRank" DESC, q."agreementRank" DESC, q."shadeKey" ASC`;

/**
 * Build the count + page statements for the queue. Filters are bound parameters; the only
 * interpolated text is fixed SQL chosen by booleans.
 */
export function buildQueueQueries(options: HexLabelQueueQueryOptions): {
  count: { sql: string; params: unknown[] };
  page: { sql: string; params: unknown[] };
} {
  const params: unknown[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  const base: string[] = ["s.status <> 'user_submitted'"];
  if (options.brand) base.push(`b.name_canonical ILIKE ${add(`%${options.brand}%`)}`);
  if (options.disagreeOnly) base.push(`s.hex_agreement > ${add(MEDIUM_CONFIDENCE_MAX_DISTANCE)}`);
  if (!options.includeWithoutImages) base.push("img.image_count > 0");
  // Ground truth is for color polishes: toppers, coats and accessories have no single hex (#349).
  base.push("s.product_category = 'color'");

  const countSql = `SELECT count(*)::int AS total,
         count(lbl.training_sample_id)::int AS labeled
  ${QUEUE_FROM}
  WHERE ${base.join(" AND ")}`;
  const countParams = [...params];

  const inner = [...base];
  if (!options.showLabeled) inner.push("lbl.training_sample_id IS NULL");

  let cursorSql = "";
  if (options.cursor) {
    const l = add(options.cursor.l);
    const i = add(options.cursor.i);
    const a = add(options.cursor.a);
    const s = add(options.cursor.s);
    cursorSql = `WHERE (q."labeledRank" > ${l})
     OR (q."labeledRank" = ${l} AND q."imageRank" < ${i})
     OR (q."labeledRank" = ${l} AND q."imageRank" = ${i} AND q."agreementRank" < ${a}::numeric)
     OR (q."labeledRank" = ${l} AND q."imageRank" = ${i} AND q."agreementRank" = ${a}::numeric AND q."shadeKey" > ${s}::bigint)`;
  }
  const limit = add(options.limit);

  const pageSql = `SELECT q.*
  FROM (
    SELECT
      ${QUEUE_COLUMNS}
    ${QUEUE_FROM}
    WHERE ${inner.join(" AND ")}
  ) q
  ${cursorSql}
  ORDER BY ${HEX_LABEL_QUEUE_ORDER}
  LIMIT ${limit}`;

  return { count: { sql: countSql, params: countParams }, page: { sql: pageSql, params } };
}

/** Catalog images of the given shades, primary product image first. `$1` = bigint[] of shade ids. */
export const SHADE_IMAGES_SQL = `SELECT
       sw.shade_id::text      AS "shadeId",
       ia.image_id::text      AS "imageId",
       ia.owner_id::text      AS "dataSourceId",
       ia.storage_url         AS "storageUrl",
       sw.swatch_type         AS "swatchType",
       siu.source_url         AS "sourceUrl"
     FROM swatch sw
     JOIN image_asset ia ON ia.image_id = sw.image_id_original
     LEFT JOIN LATERAL (
       SELECT u.source_url
       FROM source_image_url u
       WHERE u.image_id = ia.image_id
       ORDER BY u.updated_at DESC
       LIMIT 1
     ) siu ON true
     WHERE sw.shade_id = ANY($1::bigint[])
       AND ia.owner_type = 'source'
     ORDER BY sw.shade_id, COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id`;

/**
 * Vendor product text of the given shades, one row each: the best listing that has a description or
 * tags (brand store, then feed / retailer by `SOURCE_KIND_RANK`; the most recently seen first).
 * `$1` = bigint[] of shade ids.
 */
export const SHADE_VENDOR_TEXT_SQL = `SELECT DISTINCT ON (ssp.shade_id)
       ssp.shade_id::text                          AS "shadeId",
       ds.name                                     AS "sourceName",
       ep.normalized_json ->> 'descriptionText'    AS "descriptionText",
       ep.normalized_json -> 'descriptors'         AS descriptors
     FROM shade_source_product ssp
     JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
     JOIN data_source ds ON ds.data_source_id = ep.data_source_id
     WHERE ssp.shade_id = ANY($1::bigint[])
       AND (
         NULLIF(btrim(ep.normalized_json ->> 'descriptionText'), '') IS NOT NULL
         OR (jsonb_typeof(ep.normalized_json -> 'descriptors') = 'array'
             AND ep.normalized_json -> 'descriptors' <> '[]'::jsonb)
       )
     ORDER BY ssp.shade_id, ${sourceKindRankSql("ds.metadata")},
              ssp.last_seen_at DESC, ep.fetched_at DESC, ep.external_product_id DESC`;

// ── Row mapping ─────────────────────────────────────────────────────────────

interface ShadeImageRow {
  shadeId: string;
  imageId: string;
  dataSourceId: string | null;
  storageUrl: string;
  swatchType: string | null;
  sourceUrl: string | null;
}

interface VendorTextRow {
  shadeId: string;
  sourceName: string;
  descriptionText: string | null;
  descriptors: unknown;
}

/** Images and vendor text of the listed shades, by shade id. */
async function loadShadeDetails(shadeIds: string[]): Promise<{
  images: Map<string, ShadeImageRow[]>;
  vendorText: Map<string, HexLabelVendorText>;
}> {
  if (shadeIds.length === 0) return { images: new Map(), vendorText: new Map() };
  const [images, texts] = await Promise.all([
    query<ShadeImageRow>(SHADE_IMAGES_SQL, [shadeIds]),
    query<VendorTextRow>(SHADE_VENDOR_TEXT_SQL, [shadeIds]),
  ]);
  const vendorText = new Map<string, HexLabelVendorText>();
  for (const { shadeId, sourceName, descriptionText, descriptors } of texts.rows) {
    const text = readProductText({ descriptionText, descriptors });
    if (text.descriptionText || text.descriptors.length > 0) vendorText.set(shadeId, { sourceName, ...text });
  }
  return { images: groupImages(images.rows), vendorText };
}

const BLOB_HOST_PATTERN = /^https?:\/\/[^/]*\.blob\./i;

function isBlobLikeUrl(url: string): boolean {
  if (BLOB_HOST_PATTERN.test(url)) return true;
  try {
    const parsed = new URL(url);
    return ["127.0.0.1", "localhost"].includes(parsed.hostname.toLowerCase()) && parsed.port === "10000";
  } catch {
    return false;
  }
}

/**
 * Browser-readable URL for a catalog image: a signed public (v2) proxy id for catalog blobs, the
 * URL itself for a non-blob http(s) URL, null otherwise (any other container, signing failure).
 */
export function readableCatalogImageUrl(storageUrl: string, requestUrl: string): string | null {
  const url = storageUrl.trim();
  if (!url) return null;
  try {
    if (isCatalogStorageUrl(url)) return toImageProxyUrl(requestUrl, url);
  } catch (error) {
    console.error(
      `[hex-labels] Omitting image: failed to build signed image proxy URL (${
        error instanceof Error ? error.message : String(error)
      })`
    );
    return null;
  }
  if (isBlobLikeUrl(url)) return null;
  return /^https?:\/\//i.test(url) ? url : null;
}

/** Dedupe by image id and keep the SQL order (primary product image first). */
function groupImages(rows: ShadeImageRow[]): Map<string, ShadeImageRow[]> {
  const byShade = new Map<string, ShadeImageRow[]>();
  for (const row of rows) {
    const list = byShade.get(row.shadeId) ?? [];
    if (!list.some((existing) => existing.imageId === row.imageId)) list.push(row);
    byShade.set(row.shadeId, list);
  }
  return byShade;
}

function toLabelImages(rows: ShadeImageRow[], requestUrl: string): HexLabelImage[] {
  const images: HexLabelImage[] = [];
  for (const row of rows) {
    const url = readableCatalogImageUrl(row.storageUrl, requestUrl);
    if (!url) continue;
    images.push({
      imageId: row.imageId,
      url,
      swatchType: row.swatchType,
      sourceUrl: row.sourceUrl,
      isPrimary: row.swatchType === "source_product",
    });
  }
  return images;
}

interface LabelColumns {
  labelId: string | null;
  labelHex: string | null;
  labelStatus: string | null;
  labelImageId: string | null;
  labelNote: string | null;
  labelMeta: unknown;
  labelUserId: string | null;
  labelAt: Date | string | null;
}

type LabelPick = { method: HexLabelSampleMethod | null; samplePoint: HexLabelSamplePoint | null };

function parseLabelMeta(meta: unknown): LabelPick & { extraColor: HexLabelExtraColor | null } {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return { method: null, samplePoint: null, extraColor: null };
  const record = meta as Record<string, unknown>;
  const extra = record.extraColor as Record<string, unknown> | null | undefined;
  const hex = parseLabelHex(extra?.hex);
  const extraColor =
    extra && hex && isThermalState(extra.role)
      ? { hex, role: extra.role, imageId: typeof extra.imageId === "string" ? extra.imageId : null, ...parsePickMeta(extra) }
      : null;
  return { ...parsePickMeta(record), extraColor };
}

function parsePickMeta(record: Record<string, unknown>): LabelPick {
  const method =
    typeof record.method === "string" && SAMPLE_METHODS.has(record.method as HexLabelSampleMethod)
      ? (record.method as HexLabelSampleMethod)
      : null;
  const point = record.samplePoint as Record<string, unknown> | undefined;
  const samplePoint =
    point && typeof point === "object" && isUnitInterval(point.x) && isUnitInterval(point.y)
      ? {
          x: point.x,
          y: point.y,
          size: typeof point.size === "number" ? point.size : 1,
          imageWidth: typeof point.imageWidth === "number" ? point.imageWidth : 0,
          imageHeight: typeof point.imageHeight === "number" ? point.imageHeight : 0,
        }
      : null;
  return { method, samplePoint };
}

function toIso(value: Date | string | null): string {
  if (value instanceof Date) return value.toISOString();
  return value ?? new Date(0).toISOString();
}

export function toHexLabel(shadeId: string, row: LabelColumns): HexLabel | null {
  if (!row.labelId) return null;
  const { method, samplePoint, extraColor } = parseLabelMeta(row.labelMeta);
  return {
    trainingSampleId: row.labelId,
    shadeId,
    hex: row.labelHex,
    unreliable: row.labelStatus === "rejected",
    imageId: row.labelImageId,
    note: row.labelNote,
    method,
    samplePoint,
    extraColor,
    labeledByUserId: row.labelUserId,
    labeledAt: toIso(row.labelAt),
  };
}

// ── GET /api/hex-labels-admin/queue ─────────────────────────────────────────

function parseFlag(value: string | null): boolean | null {
  if (value === null || value === "") return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return null;
}

interface QueueRow extends LabelColumns {
  shadeKey: string;
  shadeId: string;
  brand: string;
  name: string;
  finishes: string[] | null;
  legacyFinish: string | null;
  finishesSource: string | null;
  productCategory: string | null;
  productCategorySource: string | null;
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  hexAgreement: number | null;
  detectedHexConfidence: number | null;
  detectedHexMethod: string | null;
  /** CHECK-constrained to 'vendor' | 'manual_label' (migration 20261020024540860). */
  vendorHexSource: VendorHexSource | null;
  vendorHexLabelId: string | null;
  vendorHexPrevious: string | null;
  extraColor: ShadeExtraColor | null;
  labeledRank: number;
  imageRank: number;
  agreementRank: string;
}

function toQueueItem(
  row: QueueRow,
  details: Awaited<ReturnType<typeof loadShadeDetails>>,
  requestUrl: string
): HexLabelQueueItem {
  const finishes = row.finishes?.length ? row.finishes : row.legacyFinish ? [row.legacyFinish] : [];
  const promoted = row.vendorHexSource === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  return {
    shadeId: row.shadeId,
    brand: row.brand,
    name: row.name,
    finishes,
    finishesSource: row.finishesSource === "admin" ? "admin" : "rule",
    productCategory: resolveProductCategory(row.productCategory),
    productCategorySource: row.productCategorySource === "admin" ? "admin" : "rule",
    vendorHex: row.vendorHex,
    detectedHex: row.detectedHex,
    nameHex: row.nameHex,
    hexAgreement: row.hexAgreement,
    detectedHexConfidence: row.detectedHexConfidence,
    detectedHexMethod: row.detectedHexMethod,
    flagged: row.hexAgreement !== null && row.hexAgreement > MEDIUM_CONFIDENCE_MAX_DISTANCE,
    images: toLabelImages(details.images.get(row.shadeId) ?? [], requestUrl),
    vendorText: details.vendorText.get(row.shadeId) ?? null,
    label: toHexLabel(row.shadeId, row),
    vendorHexSource: row.vendorHexSource,
    promotedLabelId: promoted ? row.vendorHexLabelId : null,
    vendorHexPrevious: promoted ? row.vendorHexPrevious : null,
    extraColor: row.extraColor ?? null,
  };
}

/**
 * GET /api/hex-labels-admin/queue (admin-only)
 *
 * Shades to label, one page at a time: unlabeled first, shades with catalog images first, then
 * worst vendor↔detected agreement first. Query: `brand` (substring), `disagreeOnly=true`
 * (`hex_agreement > 0.10`), `showLabeled=true`, `includeWithoutImages=true`, `cursor`
 * (from `nextCursor`), `pageSize` (default 20, max 100).
 */
export async function getHexLabelQueue(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  try {
    const url = new URL(request.url);
    const search = url.searchParams;

    const flags: Record<string, boolean> = {};
    for (const name of ["disagreeOnly", "showLabeled", "includeWithoutImages"]) {
      const raw = search.get(name);
      const parsed = parseFlag(raw);
      if (raw !== null && raw !== "" && parsed === null) {
        return { status: 400, jsonBody: { error: `${name} must be true or false` } };
      }
      flags[name] = parsed ?? false;
    }

    let pageSize = HEX_LABEL_DEFAULT_PAGE_SIZE;
    const pageSizeRaw = search.get("pageSize");
    if (pageSizeRaw !== null && pageSizeRaw !== "") {
      const parsed = parseId(pageSizeRaw);
      if (parsed === null) return { status: 400, jsonBody: { error: "pageSize must be a positive integer" } };
      pageSize = Math.min(HEX_LABEL_MAX_PAGE_SIZE, parsed);
    }

    let cursor: HexLabelQueueCursor | null = null;
    const cursorRaw = search.get("cursor");
    if (cursorRaw) {
      cursor = decodeQueueCursor(cursorRaw);
      if (!cursor) return { status: 400, jsonBody: { error: "Invalid cursor" } };
    }

    const brand = search.get("brand")?.trim().slice(0, 200) || null;
    const queries = buildQueueQueries({
      brand,
      disagreeOnly: flags.disagreeOnly,
      showLabeled: flags.showLabeled,
      includeWithoutImages: flags.includeWithoutImages,
      cursor,
      limit: pageSize + 1,
    });

    const [countResult, pageResult] = await Promise.all([
      query<{ total: number; labeled: number }>(queries.count.sql, queries.count.params),
      query<QueueRow>(queries.page.sql, queries.page.params),
    ]);

    const rows = pageResult.rows.slice(0, pageSize);
    const hasMore = pageResult.rows.length > pageSize;

    const details = await loadShadeDetails(rows.map((row) => row.shadeId));
    const items: HexLabelQueueItem[] = rows.map((row) => toQueueItem(row, details, request.url));

    const last = rows[rows.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeQueueCursor({
            l: Number(last.labeledRank) === 1 ? 1 : 0,
            i: Number(last.imageRank) === 1 ? 1 : 0,
            a: String(last.agreementRank),
            s: String(last.shadeKey),
          })
        : null;

    const body: HexLabelQueueResponse = {
      items,
      nextCursor,
      total: Number(countResult.rows[0]?.total ?? 0),
      labeled: Number(countResult.rows[0]?.labeled ?? 0),
      pageSize,
      disagreementThreshold: MEDIUM_CONFIDENCE_MAX_DISTANCE,
    };
    return { status: 200, jsonBody: body };
  } catch (error) {
    return internalServerError(context, error, "Failed to load hex labeling queue", "hex-labels.queue");
  }
}

// ── GET /api/hex-labels-admin/shades/{shadeId} ──────────────────────────────

/**
 * One shade's labeling payload (same shape as a queue item), for the polish detail page (#351).
 * Mirrors the queue's scope: `user_submitted` shades are private to their creator and answer 404
 * like a missing shade; only catalog (`owner_type = 'source'`) images are returned.
 */
export async function getHexLabelShade(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  try {
    const result = await query<QueueRow>(
      `SELECT ${QUEUE_COLUMNS}
       ${QUEUE_FROM}
       WHERE s.shade_id = $1
         AND s.status <> 'user_submitted'`,
      [shadeId]
    );
    const row = result.rows[0];
    if (!row) return { status: 404, jsonBody: { error: "Shade not found" } };
    const item = toQueueItem(row, await loadShadeDetails([row.shadeId]), request.url);
    return { status: 200, jsonBody: item };
  } catch (error) {
    return internalServerError(context, error, "Failed to load hex labeling shade", "hex-labels.shade");
  }
}

// ── POST /api/hex-labels-admin/labels ───────────────────────────────────────

const LABEL_RETURNING = `training_sample_id::text AS "labelId",
         hex AS "labelHex",
         training_status AS "labelStatus",
         image_id::text AS "labelImageId",
         notes AS "labelNote",
         label_meta AS "labelMeta",
         labeled_by_user_id::text AS "labelUserId",
         updated_at AS "labelAt"`;

/**
 * Create or replace the shade's manual label (one per shade, partial unique index
 * `idx_color_training_manual_shade`). `$1` shade_id … `$12` label_meta.
 */
export const UPSERT_MANUAL_LABEL_SQL = `INSERT INTO color_training_sample
         (shade_id, data_source_id, image_id, image_urls, hex, color_name, brand_name,
          source_type, training_status, notes, labeled_by_user_id, label_meta)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, 'manual', $8, $9, $10, $11::jsonb)
       ON CONFLICT (shade_id) WHERE source_type = 'manual' AND shade_id IS NOT NULL
       DO UPDATE SET
         data_source_id = EXCLUDED.data_source_id,
         image_id = EXCLUDED.image_id,
         image_urls = EXCLUDED.image_urls,
         hex = EXCLUDED.hex,
         color_name = EXCLUDED.color_name,
         brand_name = EXCLUDED.brand_name,
         training_status = EXCLUDED.training_status,
         notes = EXCLUDED.notes,
         labeled_by_user_id = EXCLUDED.labeled_by_user_id,
         label_meta = EXCLUDED.label_meta,
         updated_at = now()
       RETURNING ${LABEL_RETURNING}`;

/** One `color_training_sample.image_urls` entry written by the labeler. */
export interface ManualLabelImageEntry {
  /** Public vendor URL (what the eval downloads); null when the source URL is unknown. */
  url: string | null;
  storage_path: string;
  image_id: string;
  swatch_type: string | null;
  /** The image the eval should score against: the sampled image (else the shade's primary). */
  is_primary: boolean;
}

/** `image_urls` for a manual label: the sampled image first and marked primary. Pure. */
export function buildManualLabelImageUrls(images: ShadeImageRow[], pickedImageId: number | null): ManualLabelImageEntry[] {
  const picked = pickedImageId !== null ? images.find((img) => Number(img.imageId) === pickedImageId) : undefined;
  const primary = picked ?? images[0];
  const ordered = primary ? [primary, ...images.filter((img) => img !== primary)] : [];
  return ordered.map((img) => ({
    url: img.sourceUrl && /^https?:\/\//i.test(img.sourceUrl) ? img.sourceUrl : null,
    storage_path: img.storageUrl,
    image_id: img.imageId,
    swatch_type: img.swatchType,
    is_primary: img === primary,
  }));
}

type LabelWrite =
  | { ok: false; error: string }
  | { ok: true; label: HexLabel; previous: HexLabel | null };

type PreparedLabel =
  | { ok: false; status: 400 | 404; error: string }
  | { ok: true; hasPublicImageUrl: boolean; method: HexLabelSampleMethod | null; write: (client: Pick<PoolClient, "query">) => Promise<LabelWrite> };

/** Checks a label against its shade and the shade's pictures; `write` saves it inside the caller's transaction. */
async function prepareLabel(input: ParsedHexLabelRequest, adminUserId: number): Promise<PreparedLabel> {
  // The queue's scope: a private `user_submitted` shade answers 404.
  const shadeResult = await query<{
    shadeId: string;
    brand: string;
    name: string;
    finish: string | null;
    finishes: string[] | null;
  }>(
    `SELECT s.shade_id::text AS "shadeId",
            s.finish,
            s.finishes,
            COALESCE(b.name_canonical, '') AS brand,
            COALESCE(s.shade_name_canonical, '') AS name
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE s.shade_id = $1
       AND s.status <> 'user_submitted'`,
    [input.shadeId]
  );
  const shade = shadeResult.rows[0];
  if (!shade) return { ok: false, status: 404, error: "Shade not found" };
  const thermal = isThermal(shade);
  if (input.extraColor && !thermal) {
    return { ok: false, status: 400, error: "Only a thermal has a second color. Set the finish to thermal first." };
  }

  const images = (await query<ShadeImageRow>(SHADE_IMAGES_SQL, [[String(input.shadeId)]])).rows;
  const uniqueImages = groupImages(images).get(String(input.shadeId)) ?? [];
  const pickedImages = [input.imageId, input.extraColor?.imageId ?? null].filter((id) => id !== null).map(Number);
  if (pickedImages.some((id) => !uniqueImages.some((img) => Number(img.imageId) === id))) {
    return { ok: false, status: 400, error: "imageId is not one of this shade's catalog images" };
  }

  const imageUrls = buildManualLabelImageUrls(uniqueImages, input.imageId);
  const primary = imageUrls.find((entry) => entry.is_primary);
  const primaryRow = uniqueImages.find((img) => img.imageId === primary?.image_id);
  const dataSourceId = primaryRow?.dataSourceId ? parseId(primaryRow.dataSourceId) : null;
  const method: HexLabelSampleMethod | null = input.method ?? (input.samplePoint ? "canvas" : input.hex ? "manual" : null);

  const write = async (client: Pick<PoolClient, "query">): Promise<LabelWrite> => {
    const previousRow = (
      await client.query<LabelColumns>(
        `SELECT ${LABEL_RETURNING}
         FROM color_training_sample
         WHERE shade_id = $1
           AND source_type = 'manual'
         FOR UPDATE`,
        [input.shadeId]
      )
    ).rows[0];
    // The plain labeler does not speak of the second color: a thermal's label keeps it, any other drops it.
    const kept = input.extraColor === undefined && thermal ? parseLabelMeta(previousRow?.labelMeta).extraColor : null;
    const extraColor = input.extraColor ?? kept;
    if (kept && input.hex && !areTwoColors(input.hex, kept.hex)) {
      return {
        ok: false,
        error: `This is almost the polish's ${kept.role} color, ${kept.hex}, picked under Thermals. Change or remove that one there first.`,
      };
    }
    const labelMeta = { method, samplePoint: input.samplePoint, ...(extraColor ? { extraColor } : {}) };
    const saved = await client.query<LabelColumns>(UPSERT_MANUAL_LABEL_SQL, [
      input.shadeId,
      dataSourceId,
      input.imageId,
      JSON.stringify(imageUrls),
      input.hex,
      shade.name,
      shade.brand,
      input.unreliable ? "rejected" : "approved",
      input.note,
      adminUserId,
      JSON.stringify(labelMeta),
    ]);
    const label = toHexLabel(shade.shadeId, saved.rows[0]);
    if (!label) throw new Error("Upsert returned no row");
    return { ok: true, label, previous: previousRow ? toHexLabel(shade.shadeId, previousRow) : null };
  };
  return { ok: true, hasPublicImageUrl: Boolean(primary?.url), method, write };
}

function trackLabelSaved(prepared: PreparedLabel & { ok: true }, label: HexLabel, replaced: boolean, adminUserId: number): void {
  trackEvent("hex_label.saved", {
    shadeId: label.shadeId,
    adminUserId,
    method: prepared.method ?? "none",
    unreliable: label.unreliable,
    replaced,
    hasPublicImageUrl: prepared.hasPublicImageUrl,
    twoColors: label.extraColor !== null,
  });
}

export async function saveHexLabel(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { status: 400, jsonBody: { error: "Invalid JSON body" } };
  }
  const parsed = parseHexLabelRequest(body);
  if (!parsed.ok) return { status: 400, jsonBody: { error: parsed.error } };

  try {
    const prepared = await prepareLabel(parsed.value, adminUserId);
    if (!prepared.ok) return { status: prepared.status, jsonBody: { error: prepared.error } };
    const result = await transaction((client) => prepared.write(client));
    if (!result.ok) return { status: 400, jsonBody: { error: result.error } };
    const { label, previous } = result;
    trackLabelSaved(prepared, label, previous !== null, adminUserId);
    const responseBody: HexLabelSaveResponse = { label, previous };
    return { status: previous ? 200 : 201, jsonBody: responseBody };
  } catch (error) {
    return internalServerError(context, error, "Failed to save hex label", "hex-labels.save");
  }
}

// ── DELETE /api/hex-labels-admin/labels/{id} ────────────────────────────────

// Deleting a promoted label keeps the promoted vendor_hex and vendor_hex_source = 'manual_label':
// the shade FK is ON DELETE SET NULL, so only the link to the label is lost. Undo it with
// DELETE /api/hex-labels-admin/shades/{shadeId}/promotion.

export async function deleteHexLabel(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const id = parseId(request.params.id);
  if (id === null) return { status: 400, jsonBody: { error: "Invalid label id" } };
  try {
    // Only manual labels: vendor_option / ai_detected samples are never deletable here.
    const result = await query<{ id: string }>(
      `DELETE FROM color_training_sample
       WHERE training_sample_id = $1
         AND source_type = 'manual'
       RETURNING training_sample_id::text AS id`,
      [id]
    );
    if (result.rows.length === 0) return { status: 404, jsonBody: { error: "Label not found" } };
    trackEvent("hex_label.deleted", { trainingSampleId: id, adminUserId });
    const responseBody: HexLabelDeleteResponse = { deleted: result.rows[0].id };
    return { status: 200, jsonBody: responseBody };
  } catch (error) {
    return internalServerError(context, error, "Failed to delete hex label", "hex-labels.delete");
  }
}

// ── Promote a label to shade.vendor_hex (#321, D12) ─────────────────────────

function promotionResponse(result: PromotionResult, event: string, adminUserId: number): HttpResponseInit {
  if (!result.ok) return { status: result.status, jsonBody: { error: result.error } };
  const body: HexLabelPromoteResponse = result.body;
  if (body.changed) {
    trackEvent(event, { shadeId: body.shadeId, adminUserId, promotedLabelId: body.promotedLabelId ?? "none" });
  }
  return { status: 200, jsonBody: body };
}

/**
 * POST /api/hex-labels-admin/labels/{id}/promote (admin-only)
 *
 * Copy an approved manual label's hex to its shade's `vendor_hex` (previous value kept for Undo,
 * audit row in the same transaction). 404 unknown / non-manual label; 409 unreliable label, no hex
 * or a private `user_submitted` shade. Idempotent.
 */
export async function promoteHexLabel(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const id = parseId(request.params.id);
  if (id === null) return { status: 400, jsonBody: { error: "Invalid label id" } };
  try {
    const result = await transaction((client) => promoteManualLabel(client, id, adminUserId));
    return promotionResponse(result, "hex_label.promoted", adminUserId);
  } catch (error) {
    return internalServerError(context, error, "Failed to promote hex label", "hex-labels.promote");
  }
}

/** DELETE /api/hex-labels-admin/labels/{id}/promote (admin-only): undo the label's promotion. */
export async function demoteHexLabel(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const id = parseId(request.params.id);
  if (id === null) return { status: 400, jsonBody: { error: "Invalid label id" } };
  try {
    const result = await transaction((client) => demoteManualLabel(client, id, adminUserId));
    return promotionResponse(result, "hex_label.demoted", adminUserId);
  } catch (error) {
    return internalServerError(context, error, "Failed to undo hex label promotion", "hex-labels.demote");
  }
}

/**
 * DELETE /api/hex-labels-admin/shades/{shadeId}/promotion (admin-only): undo a shade's promotion,
 * also when the promoted label has since been deleted.
 */
export async function demoteHexLabelShade(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  try {
    const result = await transaction((client) => demoteShadeVendorHex(client, shadeId, adminUserId));
    return promotionResponse(result, "hex_label.demoted", adminUserId);
  } catch (error) {
    return internalServerError(context, error, "Failed to undo hex label promotion", "hex-labels.demote");
  }
}

// ── Thermals: the two colors of one polish (#1070) ──────────────────────────

const THERMAL_SQL = `(
    '${THERMAL_FINISH}' = ANY(s.finishes)
    OR (cardinality(COALESCE(s.finishes, ARRAY[]::text[])) = 0 AND lower(s.finish) = '${THERMAL_FINISH}')
  )`;

/**
 * The first color moved to where the second one is (a detection run read the other state): users see one
 * color, so the polish is to be labeled again.
 */
const NEARLY_SAME_SQL = `(x.shade_id IS NOT NULL AND COALESCE(${oklabDistanceSql("s", {
  L: "x.oklab_l",
  a: "x.oklab_a",
  b: "x.oklab_b",
})} <= ${EXTRA_COLOR_MIN_DISTANCE}, false))`;

/** Which of the three lists a thermal is on; NULL = none (no thermal any more and never labeled). */
const THERMAL_STATE_SQL = `CASE
    WHEN ${NEARLY_SAME_SQL} THEN 'todo'
    WHEN x.shade_id IS NOT NULL THEN 'labeled'
    WHEN NOT ${THERMAL_SQL} THEN NULL
    WHEN missing.shade_id IS NOT NULL OR img.image_count = 0 THEN 'no-picture'
    ELSE 'todo'
  END`;

const THERMAL_LIST_SQL = `
  SELECT s.shade_id::text                          AS "shadeId",
         COALESCE(b.name_canonical, '')            AS brand,
         COALESCE(s.shade_name_canonical, '')      AS name,
         COALESCE(NULLIF(s.vendor_hex, ''), NULLIF(s.detected_hex, ''), NULLIF(s.name_hex, '')) AS "displayHex",
         ${shadeExtraColorSql("s.shade_id")}       AS "extraColor",
         owned.owners,
         img.image_count                           AS "imageCount",
         picture.storage_url                       AS "storageUrl",
         missing.shade_id IS NOT NULL              AS "markedNoPicture",
         ${NEARLY_SAME_SQL}                        AS "nearlySame",
         ${THERMAL_STATE_SQL}                      AS state
  FROM shade s
  JOIN brand b ON b.brand_id = s.brand_id
  LEFT JOIN shade_extra_color x ON x.shade_id = s.shade_id AND x.position = 1
  LEFT JOIN shade_extra_color_missing missing ON missing.shade_id = s.shade_id
  LEFT JOIN color_training_sample lbl ON lbl.shade_id = s.shade_id AND lbl.source_type = 'manual'
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT ia.image_id)::int AS image_count
    FROM swatch sw
    JOIN image_asset ia ON ia.image_id = sw.image_id_original
    WHERE sw.shade_id = s.shade_id
      AND ia.owner_type = 'source'
  ) img ON true
  LEFT JOIN LATERAL (
    SELECT ia.storage_url
    FROM swatch sw
    JOIN image_asset ia ON ia.image_id = sw.image_id_original
    WHERE sw.shade_id = s.shade_id
      AND ia.owner_type = 'source'
    ORDER BY COALESCE(ia.image_id = lbl.image_id, false) DESC,
             COALESCE(sw.swatch_type = 'source_product', false) DESC,
             sw.swatch_id
    LIMIT 1
  ) picture ON true
  LEFT JOIN LATERAL (
    SELECT count(*)::int AS owners
    FROM user_inventory_item ui
    WHERE ui.shade_id = s.shade_id
      AND ui.status = 'owned'
  ) owned ON true
  WHERE s.status = 'active'
    AND s.product_category = 'color'
    AND (x.shade_id IS NOT NULL OR ${THERMAL_SQL})
  ORDER BY owned.owners DESC, brand, name, s.shade_id`;

type ThermalRow = Omit<ThermalLabelItem, "imageUrl"> & { storageUrl: string | null; state: ThermalLabelState };

const isThermalLabelState = (value: string): value is ThermalLabelState =>
  (THERMAL_LABEL_STATES as readonly string[]).includes(value);

/**
 * GET /api/hex-labels-admin/thermals?state=todo|no-picture|labeled&search= (admin-only)
 *
 * The thermals of one list, most owned first (a count, never who), with the counts of all three. Catalog
 * shades only; there are few enough (65 of 7,500) that every request reads them all.
 */
export async function getThermalLabels(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const { searchParams } = new URL(request.url);
  const state = searchParams.get("state") || "todo";
  if (!isThermalLabelState(state)) {
    return { status: 400, jsonBody: { error: `state must be one of ${THERMAL_LABEL_STATES.join(", ")}` } };
  }
  const words = (searchParams.get("search") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  try {
    const { rows } = await query<ThermalRow>(THERMAL_LIST_SQL);
    const count = (wanted: ThermalLabelState) => rows.filter((row) => row.state === wanted).length;
    const items = rows
      .filter((row) => {
        const text = `${row.brand} ${row.name}`.toLowerCase();
        return row.state === state && words.every((word) => text.includes(word));
      })
      .map(({ state: _state, storageUrl, ...row }) => ({
        ...row,
        displayHex: normalizeHexColor(row.displayHex),
        imageUrl: storageUrl ? readableCatalogImageUrl(storageUrl, request.url) : null,
      }));
    const body: ThermalLabelListResponse = {
      items,
      counts: {
        todo: count("todo"),
        noPicture: count("no-picture"),
        labeled: count("labeled"),
        checked: rows.filter((row) => row.state === "labeled" && row.extraColor?.checkedAt).length,
      },
    };
    return { status: 200, jsonBody: body };
  } catch (error) {
    return internalServerError(context, error, "Failed to load the thermals", "hex-labels.thermals");
  }
}

/**
 * POST /api/hex-labels-admin/shades/{shadeId}/checked (admin-only), body `ThermalCheckRequest`: both colors
 * were looked at and are right. The request names the colors that were seen; when they changed since, 409.
 */
export async function checkThermalLabel(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  try {
    const seen = (await readJsonObject(request)) as Partial<Record<keyof ThermalCheckRequest, unknown>>;
    const displayHex = parseLabelHex(seen.displayHex);
    const extraHex = parseLabelHex(seen.extraHex);
    if (!displayHex || !extraHex || !isThermalState(seen.role)) {
      return { status: 400, jsonBody: { error: "displayHex, extraHex and role are required" } };
    }
    const checked = await transaction(async (client) => {
      const { rows } = await client.query<{ hex: string | null }>(
        `SELECT COALESCE(NULLIF(vendor_hex, ''), NULLIF(detected_hex, ''), NULLIF(name_hex, '')) AS hex
         FROM shade
         WHERE shade_id = $1
           AND status <> 'user_submitted'
         FOR UPDATE`,
        [shadeId]
      );
      if (rows.length === 0 || normalizeHexColor(rows[0].hex) !== displayHex) return null;
      const updated = await client.query(
        `UPDATE shade_extra_color
         SET checked_at = now(),
             checked_by_user_id = $4,
             checked_first_hex = $5
         WHERE shade_id = $1
           AND position = 1
           AND hex = $2
           AND role = $3`,
        [shadeId, extraHex, seen.role, adminUserId, displayHex]
      );
      return updated.rowCount ? (await readExtraColor(client, shadeId)).color : null;
    });
    if (!checked) {
      return { status: 409, jsonBody: { error: "The colors have changed since. Look at them again." } };
    }
    trackEvent("hex_label.thermal_checked", { shadeId, adminUserId });
    return { status: 200, jsonBody: { shadeId: String(shadeId), extraColor: checked } };
  } catch (error) {
    if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
    return internalServerError(context, error, "Failed to mark the colors as checked", "hex-labels.check");
  }
}

/**
 * POST | DELETE /api/hex-labels-admin/shades/{shadeId}/no-picture (admin-only): no picture of this thermal
 * shows both states, so it leaves the list to label; DELETE puts it back.
 */
export async function setThermalNoPicture(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  const marked = request.method !== "DELETE";
  try {
    const shade = await query(`SELECT 1 FROM shade WHERE shade_id = $1 AND status <> 'user_submitted'`, [shadeId]);
    if (shade.rows.length === 0) return { status: 404, jsonBody: { error: "Shade not found" } };
    if (marked) {
      await query(
        `INSERT INTO shade_extra_color_missing (shade_id, set_by_user_id) VALUES ($1, $2) ON CONFLICT (shade_id) DO NOTHING`,
        [shadeId, adminUserId]
      );
    } else {
      await query(`DELETE FROM shade_extra_color_missing WHERE shade_id = $1`, [shadeId]);
    }
    return { status: 200, jsonBody: { shadeId: String(shadeId), markedNoPicture: marked } };
  } catch (error) {
    return internalServerError(context, error, "Failed to save the mark", "hex-labels.no-picture");
  }
}

/**
 * The answer to a committed step. The change is saved whatever happens to the read after it, so a failed read
 * leaves `extraColor` out and still answers 200 with the `undoId`: an error would say "not saved" and lose Undo (#1112).
 */
async function thermalStepAnswer(
  context: InvocationContext,
  shadeId: number,
  step: ThermalStep,
  event: string,
  adminUserId: number
): Promise<HttpResponseInit> {
  if (!step.ok) return { status: step.status, jsonBody: { error: step.error } };
  trackEvent(event, { shadeId, adminUserId });
  const body: ThermalColorsResponse = { shadeId: String(shadeId), undoId: step.undoId };
  try {
    body.extraColor = (await readExtraColor({ query } as unknown as Pick<PoolClient, "query">, shadeId)).color;
  } catch (error) {
    context.error("[hex-labels.two-colors] Saved, but the second color could not be read back:", error);
    trackException(error, { handler: "hex-labels.two-colors-read-back", invocationId: context.invocationId, shadeId });
  }
  return { status: 200, jsonBody: body };
}

/**
 * PUT | DELETE /api/hex-labels-admin/shades/{shadeId}/two-colors (admin-only)
 *
 * PUT: body `HexLabelRequest` with `extraColor`: saves the label and shows both colors, in one transaction.
 * DELETE: takes the second color off the shade and off its label; the first color is not touched. Either
 * answers the `undoId` its Undo needs (null when nothing was there to remove).
 */
export async function changeThermalColors(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  try {
    if (request.method === "DELETE") {
      const step = await transaction((client) => removeThermalColor(client, shadeId, adminUserId));
      return await thermalStepAnswer(context, shadeId, step, "hex_label.thermal_removed", adminUserId);
    }
    const parsed = parseHexLabelRequest({ ...(await readJsonObject(request)), shadeId });
    if (!parsed.ok) return { status: 400, jsonBody: { error: parsed.error } };
    if (!parsed.value.extraColor) return { status: 400, jsonBody: { error: "hex and extraColor are required" } };
    const prepared = await prepareLabel(parsed.value, adminUserId);
    if (!prepared.ok) return { status: prepared.status, jsonBody: { error: prepared.error } };
    let saved: (LabelWrite & { ok: true }) | null = null;
    const step = await transaction((client) =>
      saveThermalColors(client, shadeId, adminUserId, async () => {
        const result = await prepared.write(client);
        if (!result.ok) throw new Error(result.error);
        saved = result;
        return Number(result.label.trainingSampleId);
      })
    );
    const written = saved as (LabelWrite & { ok: true }) | null;
    if (written) trackLabelSaved(prepared, written.label, written.previous !== null, adminUserId);
    return await thermalStepAnswer(context, shadeId, step, "hex_label.thermal_saved", adminUserId);
  } catch (error) {
    if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
    return internalServerError(context, error, "Failed to change the two colors", "hex-labels.two-colors");
  }
}

/** POST /api/hex-labels-admin/shades/{shadeId}/two-colors/undo (admin-only), body `{ undoId }`: 409 when changed since. */
export async function undoThermalColorsChange(
  request: HttpRequest,
  context: InvocationContext,
  adminUserId: number
): Promise<HttpResponseInit> {
  const shadeId = parseId(request.params.shadeId);
  if (shadeId === null) return { status: 400, jsonBody: { error: "Invalid shade id" } };
  try {
    const undoId = parseId((await readJsonObject(request)).undoId);
    if (undoId === null) return { status: 400, jsonBody: { error: "undoId is required" } };
    const step = await transaction((client) => undoThermalColors(client, shadeId, undoId, adminUserId));
    return await thermalStepAnswer(context, shadeId, step, "hex_label.thermal_undone", adminUserId);
  } catch (error) {
    if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
    return internalServerError(context, error, "Failed to undo", "hex-labels.two-colors-undo");
  }
}

app.http("admin-hex-labels-shade-two-colors", {
  methods: ["PUT", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}/two-colors",
  handler: withCors(withAdmin(changeThermalColors)),
});

app.http("admin-hex-labels-shade-two-colors-undo", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}/two-colors/undo",
  handler: withCors(withAdmin(undoThermalColorsChange)),
});

app.http("admin-hex-labels-thermals", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/thermals",
  handler: withCors(withAdmin(async (request, context) => getThermalLabels(request, context))),
});

app.http("admin-hex-labels-shade-checked", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}/checked",
  handler: withCors(withAdmin(checkThermalLabel)),
});

app.http("admin-hex-labels-shade-no-picture", {
  methods: ["POST", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}/no-picture",
  handler: withCors(withAdmin(setThermalNoPicture)),
});

app.http("admin-hex-labels-queue", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/queue",
  handler: withCors(withAdmin(async (request, context) => getHexLabelQueue(request, context))),
});

app.http("admin-hex-labels-shade", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}",
  handler: withCors(withAdmin(async (request, context) => getHexLabelShade(request, context))),
});

app.http("admin-hex-labels-save", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/labels",
  handler: withCors(withAdmin(saveHexLabel)),
});

app.http("admin-hex-labels-item", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/labels/{id}",
  handler: withCors(withAdmin(deleteHexLabel)),
});

app.http("admin-hex-labels-promote", {
  methods: ["POST", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/labels/{id}/promote",
  handler: withCors(
    withAdmin((request, context, adminUserId) =>
      request.method === "DELETE"
        ? demoteHexLabel(request, context, adminUserId)
        : promoteHexLabel(request, context, adminUserId)
    )
  ),
});

app.http("admin-hex-labels-shade-promotion", {
  methods: ["DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "hex-labels-admin/shades/{shadeId}/promotion",
  handler: withCors(withAdmin(demoteHexLabelShade)),
});
