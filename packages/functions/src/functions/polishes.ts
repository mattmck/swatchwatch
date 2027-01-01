import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import {
  Polish,
  PolishCreateRequest,
  HeldPolishResponse,
  PolishCreateResponse,
  PolishSaved,
  PolishUpdateRequest,
  PolishListResponse,
  PolishImageMatchResponse,
  MEDIUM_CONFIDENCE_MAX_DISTANCE,
  resolveDisplayHexDetailed,
  type HexReviewItem,
  type HexReviewResponse,
  type HexReviewSort,
  type PolishChangedResponse,
  type PolishDeleteRequest,
  type PolishDeleteResponse,
  type PolishExpectation,
  type PolishHasDetailsResponse,
  type PolishStatus,
  isPolishStatus,
  type ShadeIdentityTakenResponse,
  type CollectionExportFormat,
  resolveProductCategory,
  NO_PLACE,
  POLISH_IDS_MAX,
  parsePlaceFilter,
  type PolishIdsResponse,
} from "swatchwatch-shared";
import { query, transaction } from "../lib/db";
import { retryDeadlocks } from "../lib/deadlocks";
import { withAuth, withAdmin } from "../lib/auth";
import { withCors } from "../lib/http";
import { withGzipJson } from "../lib/compress-json";
import { internalServerError } from "../lib/errors";
import { ImageProxyScopeError, toImageProxyUrl } from "../lib/image-proxy";
import { detectHexWithAzureOpenAI } from "../lib/ai-color-detection";
import { snapDetectionToImage } from "../lib/hex-snap";
import { sourceOfPhoto } from "../lib/polish-backdrop";
import {
  DETECTED_HEX_METHOD_CLIENT_SUPPLIED,
  provenanceFromDetection,
} from "../lib/hex-provenance";
import {
  deleteBlobFromStorageUrl,
  isCatalogStorageUrl,
  isUserMediaStorageUrl,
  readBlobFromStorageUrl,
  userMediaContainer,
} from "../lib/blob-storage";
import { releaseCaptureFrames } from "../lib/capture-frame-store";
import { reportScanEnded, type EndedCaptureSession } from "../lib/capture-failure";
import { prepareReviewSave, recordReviewSave, ReviewSaveRefusedError } from "../lib/capture-review-save";
import {
  CaptureSessionNotFoundError,
  CaptureSessionStateError,
  isValidUuid,
  captureOutcomeForStatus,
  findSavedShade,
  lockCaptureSession,
  markCaptureSessionCreatedShade,
  RECORD_ADDED_SHADE_SQL,
  recordCaptureOutcome,
  type LockedCaptureSession,
} from "../lib/capture-session";
import {
  cacheDelete,
  cacheDeleteByPrefix,
  cacheGetJson,
  cacheSetJson,
  hashCacheKey,
} from "../lib/cache";
import { trackEvent, trackException } from "../lib/telemetry";
import { deleteNailPhotoBlobs, detachNailPhotosForShade } from "../lib/nail-photos";
import {
  assertAsExpected,
  parseExpectation,
  planRemoval,
  PolishChangedError,
  PolishHasDetailsError,
  recordWishlisted,
} from "../lib/inventory-guard";
import { readLearnedBarcode, readSavedRow, recordSaveUndo } from "../lib/capture-undo";
import { assertOwnPlace, OWN_PLACE_SQL, PLACED_SQL, STORAGE_PLACE_JSON_SQL } from "../lib/storage-places";
import { storagePlaceAnswer } from "../lib/storage-places-http";
import { invalidateAllCollectionStats, invalidatePolishCachesForUser } from "../lib/polish-cache";
import { recomputeWearStats } from "../lib/manicure";
import { VENDOR_HEX_SOURCE_USER } from "../lib/vendor-hex";
import { normalizeGtin, rememberUserShadeBarcode, type NormalizedGtin } from "../lib/barcodes";
import {
  extractImagePalette,
  MatchImageInputError,
  parseMatchImageRequest,
  rankColorMatches,
  rankPolishMatches,
  type ParsedMatchImageRequest,
} from "../lib/color-match";
import {
  canonicalizeFinish,
  canonicalizeFinishes,
  loadFinishCatalog,
  requestCarriesFinishData,
  resolveRequestedFinishes,
  type ShadeFinishUpdate,
} from "../lib/finishes";
import { DETECTED_FINISHES_SQL, FINISH_SORT_SQL, finishFilterSql } from "../lib/detected-finishes";
import { withBuyUrls } from "../lib/buy-link";
import { existingShadeSql } from "../lib/shade-identity";
import { parseColorFamilyFilter } from "../lib/color-family-filter";
import { parseProductCategoryFilter } from "../lib/product-category-filter";
import {
  asAnotherBottle,
  catalogBrandName,
  findCatalogShadeByName,
  findHeldShadeByName,
  lockPolishCreates,
  readHeldStatus,
  settleRetry,
  type NamedAdd,
} from "../lib/manual-add";
import { TONE_SQL, parseToneFilter } from "../lib/tone-filter";
import { GAP_SQUARE_SQL, parseGapSquareFilter } from "../lib/gap-square";
import {
  EXTRA_COLOR_JOIN_SQL,
  NEAR_HEX_TIER_SQL,
  buildNearHexDistanceSql,
  parseNearHexFilter,
  parseWithinFilter,
} from "../lib/near-hex";
import { EXTRA_COLORS_JSON_SQL } from "../lib/extra-color";
import { buildPolishSearchSql } from "../lib/polish-search";
import { buildMatchCandidateWhere } from "../lib/match-image-query";
import {
  ARCHIVE_EVENT_EDIT_WINDOW_HOURS,
  ARCHIVE_EVENT_TYPES,
  InventoryValidationError,
  UNTRIED_SQL,
  defaultStatusForNewItem,
  parseBooleanFlag,
  parseInventoryFields,
  parseStatusFilter,
  planArchiveEvent,
  providedInventoryFields,
  type ArchiveEventPlan,
  type InventoryFieldsUpdate,
} from "../lib/inventory";
import {
  CollectionExportRequestError,
  buildCollectionExport,
  parseExportFormat,
} from "../lib/collection-export";
import { PoolClient } from "pg";
import { sourceKindRankSql } from "../lib/source-settings";
import { parseIdText, parsePagingNumber, parsePolishBody, POLISH_MAX_QUANTITY, searchText } from "../lib/polish-request";
import { RequestBodyError, readBytesCapped, readJsonObject } from "../lib/request-body";

const FINISH_NORMALIZATION_MAP: Record<string, string> = {
  cream: "creme",
};

export function normalizeFinish(value?: string | null): string | null {
  if (!value) return null;
  const normalized = value.trim().toLowerCase();
  return FINISH_NORMALIZATION_MAP[normalized] || normalized || null;
}

/** Legacy single finish to store/match on `shade.finish` for a request. */
function primaryFinishForRequest(
  body: Pick<PolishCreateRequest, "finish">,
  finishUpdate: ShadeFinishUpdate | undefined
): string | undefined {
  return body.finish || finishUpdate?.values[0] || undefined;
}

/** The finishes an add by name looks for the held polish with. */
function finishesNamed(body: Pick<PolishCreateRequest, "finish">, finishUpdate: ShadeFinishUpdate | undefined): string[] {
  return finishUpdate?.values ?? [normalizeFinish(body.finish)].filter((finish) => finish !== null);
}

/*
 * Catalog write rule for user requests (#224, decision 1b).
 *
 * Shades are shared catalog rows. A user's request writes finish and color fields to the
 * catalog ONLY when the request creates the shade (`findOrCreateShade`'s INSERT branch). A
 * request that adopts, matches or updates an existing shared shade never changes its
 * `finishes`, `finish` or color columns, not even to fill an empty value: ingestion
 * connectors and admins own catalog data. The one exception is the caller's own private
 * `user_submitted` shade (`ownSubmitted`): it is still the caller's creation, invisible to
 * other users until an admin promotes it, so its creator may keep correcting it.
 */

/**
 * Apply a requested finish change to the caller's own `user_submitted` shade. A no-op for
 * every other shade (catalog write rule above). `shade.finish` (the legacy single field and
 * part of the dedup key) is never written here.
 */
async function applyShadeFinishUpdate(
  client: PoolClient,
  shadeId: number,
  finishUpdate: ShadeFinishUpdate | undefined,
  ownSubmitted: boolean
): Promise<void> {
  if (!finishUpdate || !ownSubmitted) return;

  if (finishUpdate.mode === "replace") {
    await client.query(
      `UPDATE shade SET finishes = $2::text[], updated_at = now() WHERE shade_id = $1`,
      [shadeId, finishUpdate.values]
    );
    return;
  }
  if (finishUpdate.values.length === 0) return;
  // Append new finishes, keeping existing order (primary first) and de-duplicating.
  await client.query(
    `UPDATE shade
     SET finishes = ARRAY(
           SELECT f
           FROM unnest(COALESCE(finishes, ARRAY[]::text[]) || $2::text[]) WITH ORDINALITY AS u(f, ord)
           GROUP BY f
           ORDER BY min(ord)
         ),
         updated_at = now()
     WHERE shade_id = $1`,
    [shadeId, finishUpdate.values]
  );
}

/**
 * Visibility of a shade to a user (alias `s` = shade, `ui` = the caller's inventory join,
 * `$1` = caller id as in POLISH_SELECT). Shades created through the user API start as
 * `user_submitted` and stay private to their creator (and anyone holding them in inventory)
 * until an admin promotes them to `active`. A submission an admin merged into another shade
 * (`merged_into_shade_id`, admin review queue) is retired and visible to nobody.
 *
 * Accessories (`product_category = 'accessory'`, #347) and `excluded` shades are shown only to
 * users who hold them (an inventory row), the same way: they never appear in discovery.
 */
export const POLISH_VISIBLE_SQL = `(s.merged_into_shade_id IS NULL AND (s.status <> 'user_submitted' OR s.created_by_user_id = $1 OR ui.inventory_item_id IS NOT NULL) AND ((s.product_category <> 'accessory' AND s.status <> 'excluded') OR ui.inventory_item_id IS NOT NULL))`;

/**
 * Everything the caller could add: any shade that is not `owned`, catalog-only shades included. Not one
 * on the destash list: that bottle is still there, and on its way out (#1042).
 */
export const NOT_OWNED_SQL = `(ui.status IS NULL OR ui.status NOT IN ('owned', 'destash'))`;

/** The polish was deleted elsewhere since the caller loaded it. */
class NotInCollectionError extends Error {}

/** Thrown inside the rename transaction (rolling it back) when the new identity is taken. */
class ShadeIdentityTakenError extends Error {
  constructor(readonly existingShadeId: number) {
    super("Another shade already has that brand and name");
  }
}

/**
 * Rename the caller's own private `user_submitted` shade in place (brand and/or name), keeping
 * its `shade_id` so every inventory, mani and event row stays attached. Throws
 * `ShadeIdentityTakenError` (rolling the transaction back) when another shade the caller can see
 * already has the new brand + name (+ the shade's own legacy `finish`, the dedup key, which a
 * rename never changes). Never touches a shade that is not the caller's own unmerged submission.
 */
async function renameOwnShade(
  client: PoolClient,
  userId: number,
  shadeId: number,
  brandName: string,
  shadeName: string
): Promise<void> {
  await lockPolishCreates(client, userId);
  await client.query(
    `INSERT INTO brand (name_canonical) VALUES ($1) ON CONFLICT (name_canonical) DO NOTHING`,
    [brandName]
  );
  const brandResult = await client.query<{ brand_id: number }>(
    `SELECT brand_id FROM brand WHERE name_canonical = $1`,
    [brandName]
  );
  const brandId = brandResult.rows[0].brand_id;

  const own = await client.query<{ finish: string | null }>(
    `SELECT finish FROM shade
     WHERE shade_id = $1
       AND status = 'user_submitted'
       AND created_by_user_id = $2
       AND merged_into_shade_id IS NULL
     FOR UPDATE`,
    [shadeId, userId]
  );
  if (own.rows.length === 0) {
    throw new Error("Own shade not found for rename");
  }

  const taken = await client.query<{ shade_id: number }>(
    `SELECT s.shade_id
     FROM shade s
     WHERE s.brand_id = $1
       AND s.shade_name_canonical = $2
       AND s.product_line_id IS NULL
       AND COALESCE(s.finish, '') = COALESCE($3, '')
       AND s.shade_id <> $5
       AND s.merged_into_shade_id IS NULL
       AND s.status <> 'excluded'
       AND s.product_category <> 'accessory'
       AND (s.status <> 'user_submitted' OR s.created_by_user_id = $4)
     ORDER BY (s.status = 'user_submitted') ASC, s.shade_id ASC
     LIMIT 1`,
    [brandId, shadeName, own.rows[0].finish, userId, shadeId]
  );
  if (taken.rows.length > 0) {
    throw new ShadeIdentityTakenError(Number(taken.rows[0].shade_id));
  }

  await client.query(
    `UPDATE shade
     SET brand_id = $2, shade_name_canonical = $3, updated_at = now()
     WHERE shade_id = $1 AND status = 'user_submitted' AND created_by_user_id = $4`,
    [shadeId, brandId, shadeName, userId]
  );
}

/**
 * Look up a shade by id if the caller may see it. Returns null when it is missing, another
 * user's private `user_submitted` shade, or retired by an admin merge (callers answer 404 for
 * all of them, so existence never leaks).
 */
async function getVisibleShade(
  shadeId: number,
  userId: number
): Promise<{ ownSubmitted: boolean; brand: string | null; shadeName: string | null } | null> {
  const result = await query<{ ownSubmitted: boolean; brand: string | null; shadeName: string | null }>(
    `SELECT (s.status = 'user_submitted' AND s.created_by_user_id = $2) AS "ownSubmitted",
            b.name_canonical AS brand,
            s.shade_name_canonical AS "shadeName"
     FROM shade s
     LEFT JOIN brand b ON b.brand_id = s.brand_id
     WHERE s.shade_id = $1
       AND s.merged_into_shade_id IS NULL
       AND (
         s.status <> 'user_submitted'
         OR s.created_by_user_id = $2
         OR EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id AND ui.user_id = $2)
       )
     LIMIT 1`,
    [shadeId, userId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return { ownSubmitted: Boolean(row.ownSubmitted), brand: row.brand ?? null, shadeName: row.shadeName ?? null };
}

interface ShadeColorData {
  colorName?: string | null;
  vendorHex?: string | null;
  detectedHex?: string | null;
  nameHex?: string | null;
}

function hasShadeColorData(colorData: ShadeColorData): boolean {
  return Boolean(colorData.colorName || colorData.vendorHex || colorData.detectedHex || colorData.nameHex);
}

/**
 * Write color corrections to the caller's own `user_submitted` shade: provided values replace
 * stored ones. A no-op for every other shade (catalog write rule above).
 */
async function applyShadeColorUpdate(
  client: PoolClient,
  shadeId: number,
  colorData: ShadeColorData,
  ownSubmitted: boolean
): Promise<void> {
  if (!ownSubmitted || !hasShadeColorData(colorData)) return;
  await client.query(
    `UPDATE shade SET
       color_name   = COALESCE($2, color_name),
       vendor_hex   = COALESCE($3, vendor_hex),
       -- The user's own pick: a vendor's color replaces it once the shade is in the catalog.
       vendor_hex_source = CASE WHEN $3 IS NOT NULL THEN '${VENDOR_HEX_SOURCE_USER}' ELSE vendor_hex_source END,
       detected_hex = COALESCE($4, detected_hex),
       name_hex     = COALESCE($5, name_hex),
       -- When this request changes detected_hex, record it as client-supplied and clear the
       -- AI provenance that no longer describes it; hex_agreement is a generated column.
       detected_hex_method = CASE
         WHEN $4 IS NOT NULL AND detected_hex IS DISTINCT FROM $4 THEN $6
         ELSE detected_hex_method END,
       detected_hex_confidence = CASE
         WHEN $4 IS NOT NULL AND detected_hex IS DISTINCT FROM $4 THEN NULL
         ELSE detected_hex_confidence END,
       detected_hex_model = CASE
         WHEN $4 IS NOT NULL AND detected_hex IS DISTINCT FROM $4 THEN NULL
         ELSE detected_hex_model END,
       detected_hex_prompt_version = CASE
         WHEN $4 IS NOT NULL AND detected_hex IS DISTINCT FROM $4 THEN NULL
         ELSE detected_hex_prompt_version END,
       detected_hex_at = CASE
         WHEN $4 IS NOT NULL AND detected_hex IS DISTINCT FROM $4 THEN now()
         ELSE detected_hex_at END,
       updated_at   = now()
     WHERE shade_id = $1`,
    [
      shadeId,
      colorData.colorName || null,
      colorData.vendorHex || null,
      colorData.detectedHex || null,
      colorData.nameHex || null,
      DETECTED_HEX_METHOD_CLIENT_SUPPLIED,
    ]
  );
}

/** Save the collection name of the caller's own `user_submitted` shade; an empty one clears it. */
async function applyShadeCollectionUpdate(
  client: PoolClient,
  shadeId: number,
  collection: string | null | undefined,
  ownSubmitted: boolean
): Promise<void> {
  if (!ownSubmitted || collection === undefined) return;
  await client.query(`UPDATE shade SET collection = $2, updated_at = now() WHERE shade_id = $1`, [
    shadeId,
    collection?.trim() || null,
  ]);
}

/**
 * Shared SELECT fragment — returns global shade data plus the requesting user's inventory fields.
 * `$1` is always the requesting user id so list/detail queries can join consistently.
 */
const POLISH_COLUMNS = `
    s.shade_id::text                             AS id,
    s.shade_id::text                             AS "shadeId",
    -- True only for the caller's own private (not yet approved/merged) submission; never for another user's shade.
    COALESCE(s.status = 'user_submitted' AND s.created_by_user_id = $1 AND s.merged_into_shade_id IS NULL, false) AS "ownSubmitted",
    ui.inventory_item_id::text                   AS "inventoryItemId",
    $1::text                                     AS "userId",
    COALESCE(b.name_canonical, '')               AS brand,
    COALESCE(s.shade_name_canonical, '')         AS name,
    COALESCE(s.color_name, '')                   AS color,
    s.vendor_hex                                 AS "vendorHex",
    COALESCE(s.vendor_hex IS NOT NULL AND s.vendor_hex_source = 'user', false) AS "vendorHexPicked",
    COALESCE(s.vendor_hex IS NOT NULL AND s.vendor_hex_source = 'manual_label', false) AS "vendorHexChecked",
    s.detected_hex                               AS "detectedHex",
    s.name_hex                                   AS "nameHex",
    -- detected_hex provenance (migration 20261017024958000_shade-detected-hex-provenance). NUMERIC columns are cast so node-postgres
    -- returns numbers instead of strings.
    s.detected_hex_confidence::float8            AS "detectedHexConfidence",
    s.detected_hex_method                        AS "detectedHexMethod",
    s.detected_hex_model                         AS "detectedHexModel",
    s.detected_hex_prompt_version                AS "detectedHexPromptVersion",
    s.detected_hex_at                            AS "detectedHexAt",
    s.hex_agreement::float8                      AS "hexAgreement",
    s.color_family                               AS "colorFamily",
    ${EXTRA_COLORS_JSON_SQL} AS "extraColors",
    -- Product category (migration 20261022190729000_shade-product-category, #349).
    s.product_category                           AS "productCategory",
    -- Legacy single finish; falls back to the primary multi-finish value when unset.
    COALESCE(NULLIF(s.finish, ''), s.finishes[1], '') AS finish,
    COALESCE(s.finishes, ARRAY[]::text[])        AS finishes,
    ${DETECTED_FINISHES_SQL} AS "detectedFinishes",
    COALESCE(s.collection, '')                   AS collection,
    ui.quantity,
    -- Inventory status model (migration 20261017061336791_inventory-status). NULL status means
    -- the caller has no inventory row (plain catalog entry); "untried" is derived, not stored.
    ui.status,
    COALESCE(${UNTRIED_SQL}, false) AS "isUntried",
    ui.tried_at                                  AS "triedAt",
    ui.last_worn_at                              AS "lastWornAt",
    ui.wear_count                                AS "wearCount",
    ui.purchase_price::float8                    AS "purchasePrice",
    ui.purchase_currency                         AS "purchaseCurrency",
    ui.size_display                              AS size,
    ui.rating,
    ui.notes,
    swatch_img.storage_url                       AS "swatchImageUrl",
    ui.tags,
    ${STORAGE_PLACE_JSON_SQL} AS "storagePlace",
    ui.purchase_date                             AS "purchaseDate",
    ui.expiration_date                           AS "expirationDate",
    COALESCE(ui.created_at, s.created_at)        AS "createdAt",
    COALESCE(ui.updated_at, s.updated_at)        AS "updatedAt"`;

/** What a list filters and sorts by: the shade (joined by the caller as `s`), its brand and the caller's row. */
const POLISH_JOINS = `
  JOIN brand b ON s.brand_id = b.brand_id
  LEFT JOIN user_inventory_item ui
    ON ui.shade_id = s.shade_id
   AND ui.user_id = $1`;

const SWATCH_IMAGE_JOIN = `
  LEFT JOIN LATERAL (
    SELECT ia.storage_url
    FROM swatch sw
    JOIN image_asset ia ON ia.image_id = sw.image_id_original
    WHERE sw.shade_id = s.shade_id
    ORDER BY COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id DESC
    LIMIT 1
  ) AS swatch_img ON true`;

const POLISH_SELECT = `
  SELECT
${POLISH_COLUMNS}
  FROM shade s${POLISH_JOINS}${SWATCH_IMAGE_JOIN}`;

/**
 * One page of the polish list. The inner query filters, counts (`totalCount`, so a page and its
 * total come from one scan) and sorts on the shade, brand and inventory columns alone; the swatch
 * photo is looked up only for the shades of the page, not for every shade that matches.
 * `limitSql` holds the LIMIT / OFFSET placeholders. The outer query sorts the page again: a join
 * does not keep the order of its input. `distance` (`nearHex`) needs `EXTRA_COLOR_JOIN_SQL` in `joins`.
 */
function buildPolishPageSql(parts: {
  where: string;
  orderBy: string;
  limitSql: string;
  joins: string;
  distance?: { sql: string; roleSql: string };
}): string {
  const distance = parts.distance
    ? `, ${parts.distance.sql} AS "colorDistance", ${parts.distance.roleSql} AS "colorDistanceRole"`
    : "";
  return `
  SELECT
${POLISH_COLUMNS},
    page."totalCount"${parts.distance ? ',\n    page."colorDistance",\n    page."colorDistanceRole"' : ""}
  FROM (
    SELECT s.shade_id, COUNT(*) OVER() AS "totalCount"${distance}
    FROM shade s${POLISH_JOINS}${parts.joins}
    WHERE ${parts.where}
    ORDER BY ${parts.orderBy}
    ${parts.limitSql}
  ) AS page
  JOIN shade s ON s.shade_id = page.shade_id${POLISH_JOINS}${SWATCH_IMAGE_JOIN}
  ORDER BY ${parts.orderBy}`;
}

/**
 * Find or create a brand + shade, returning the shade_id.
 * Uses a transaction client so this can be part of a larger transaction.
 *
 * `colorData` and `finishUpdate` are written in full when a new shade is inserted. A matched
 * existing shade is left untouched unless it is the caller's own `user_submitted` shade (see the
 * catalog write rule above).
 *
 * `matchCatalogName` (a manual add) also takes the catalog shade with the same name key and no
 * contradicting finish before creating one. The CSV import leaves it off: there the user has seen
 * the candidates and asked for a new polish.
 */
export async function findOrCreateShade(
  client: PoolClient,
  userId: number,
  brandName: string,
  shadeName: string,
  finish?: string,
  collection?: string,
  colorData?: ShadeColorData,
  finishUpdate?: ShadeFinishUpdate,
  options: { matchCatalogName?: boolean } = {}
): Promise<number> {
  await lockPolishCreates(client, userId);
  // Find or create brand
  await client.query(
    `INSERT INTO brand (name_canonical) VALUES ($1) ON CONFLICT (name_canonical) DO NOTHING`,
    [brandName]
  );
  const brandResult = await client.query<{ brand_id: number }>(
    `SELECT brand_id FROM brand WHERE name_canonical = $1`,
    [brandName]
  );
  const brandId = brandResult.rows[0].brand_id;

  // An existing shade the caller can see, the catalog's before a private one.
  const existingShade = await client.query<{ shade_id: number; own_submitted: boolean; merged_into_shade_id: number | null }>(
    existingShadeSql({ brandId: "$1", name: "$2", finish: "$3", userId: "$4" }),
    [brandId, shadeName, normalizeFinish(finish), userId]
  );

  if (existingShade.rows.length > 0) {
    const shadeId = existingShade.rows[0].merged_into_shade_id ?? existingShade.rows[0].shade_id;
    const ownSubmitted = Boolean(existingShade.rows[0].own_submitted);
    if (colorData) {
      await applyShadeColorUpdate(client, shadeId, colorData, ownSubmitted);
    }
    await applyShadeFinishUpdate(client, shadeId, finishUpdate, ownSubmitted);
    return shadeId;
  }

  if (options.matchCatalogName) {
    const requested = finishUpdate?.values.length ? finishUpdate.values : [normalizeFinish(finish)].filter((f) => f !== null);
    const catalogShadeId = await findCatalogShadeByName(client, brandId, shadeName, requested);
    if (catalogShadeId !== null) return catalogShadeId;
  }

  // Create a new shade owned by the caller. It stays private ('user_submitted') until an admin
  // promotes it to 'active'.
  const newShade = await client.query<{ shade_id: number }>(
    `INSERT INTO shade (brand_id, shade_name_canonical, finish, collection, status, created_by_user_id, color_name, vendor_hex, detected_hex, name_hex, finishes,
                        detected_hex_method, detected_hex_at, vendor_hex_source)
     VALUES ($1, $2, $3, $4, 'user_submitted', $5, $6, $7, $8, $9, $10::text[],
             -- A request-supplied detected hex is recorded as client-supplied (constant, not user input).
             CASE WHEN $8::text IS NOT NULL THEN '${DETECTED_HEX_METHOD_CLIENT_SUPPLIED}' END,
             CASE WHEN $8::text IS NOT NULL THEN now() END,
             CASE WHEN $7::text IS NOT NULL THEN '${VENDOR_HEX_SOURCE_USER}' END)
     RETURNING shade_id`,
    [
      brandId, shadeName, normalizeFinish(finish), collection || null, userId,
      colorData?.colorName || null, colorData?.vendorHex || null,
      colorData?.detectedHex || null, colorData?.nameHex || null,
      finishUpdate?.values ?? [],
    ]
  );
  return newShade.rows[0].shade_id;
}

/** The status an existing row gets from `upsertInventoryItem`: $10 the one asked for, $16 a scan's Wishlist. */
const NEXT_STATUS_SQL = `CASE WHEN $10::text IS NULL OR ($16::boolean AND user_inventory_item.status = 'owned') THEN user_inventory_item.status ELSE EXCLUDED.status END`;

/** $1 inventory_item_id, $2 event types, $3 hours. The event of the current archive, while it can be corrected. */
const LATEST_ARCHIVE_EVENT_SQL = `
    SELECT inventory_event_id FROM inventory_event
    WHERE inventory_item_id = $1::bigint
      AND event_type = ANY($2::text[])
      AND created_at > now() - make_interval(hours => $3::int)
    ORDER BY created_at DESC, inventory_event_id DESC
    LIMIT 1`;

/** Where the polish was before the current archive, and with how many bottles; null when that is not known. */
async function placeBeforeArchive(
  client: PoolClient,
  inventoryItemId: string
): Promise<{ status: PolishStatus; quantity: number } | null> {
  const { rows } = await client.query<{ status: string | null; quantity: number | null }>(
    `SELECT event_payload->>'previousStatus' AS status, (event_payload->>'previousQuantity')::int AS quantity
     FROM inventory_event WHERE inventory_event_id IN (${LATEST_ARCHIVE_EVENT_SQL})`,
    [inventoryItemId, ARCHIVE_EVENT_TYPES, ARCHIVE_EVENT_EDIT_WINDOW_HOURS]
  );
  const status = rows[0]?.status ?? null;
  const quantity = rows[0]?.quantity;
  // `archived`: an event written by a later correction of the reason, which does not know.
  if (!isPolishStatus(status) || status === "archived" || typeof quantity !== "number") return null;
  return { status, quantity };
}

/**
 * Write the archive-reason `inventory_event` for an upsert (decision D5c). `inventoryItemId`
 * comes from the caller's own `(user_id, shade_id)` row, so events stay user-scoped. Only the
 * newest reason event inside `ARCHIVE_EVENT_EDIT_WINDOW_HOURS` is corrected or retracted.
 */
async function applyArchiveEventPlan(
  client: PoolClient,
  inventoryItemId: string,
  previousStatus: PolishStatus | null,
  previousQuantity: number | null,
  plan: ArchiveEventPlan
): Promise<void> {
  if (plan.kind === "none") return;
  const latestReasonEvent = LATEST_ARCHIVE_EVENT_SQL;
  const scope = [inventoryItemId, ARCHIVE_EVENT_TYPES, ARCHIVE_EVENT_EDIT_WINDOW_HOURS];
  if (plan.kind === "retract") {
    await client.query(`DELETE FROM inventory_event WHERE inventory_event_id IN (${latestReasonEvent})`, scope);
    return;
  }
  if (plan.kind === "update") {
    const updated = await client.query(
      `UPDATE inventory_event
       SET event_type = $4::text, event_payload = COALESCE(event_payload, '{}'::jsonb) || jsonb_build_object('reason', $4::text)
       WHERE inventory_event_id IN (${latestReasonEvent})`,
      [...scope, plan.eventType]
    );
    if (updated.rowCount) return;
  }
  // user_id / shade_id come from the same row: events are keyed by them so they survive
  // deleting the polish (D8, #317).
  await client.query(
    `INSERT INTO inventory_event (inventory_item_id, user_id, shade_id, event_type, event_payload)
     SELECT ui.inventory_item_id, ui.user_id, ui.shade_id, $2::text,
            jsonb_build_object('reason', $2::text, 'previousStatus', $3::text, 'previousQuantity', $4::int)
     FROM user_inventory_item ui
     WHERE ui.inventory_item_id = $1::bigint`,
    [inventoryItemId, plan.eventType, previousStatus, previousQuantity]
  );
}

/**
 * Insert or update the caller's inventory row for a shade (keyed on `(user_id, shade_id)`, so
 * it can only ever touch the caller's own row).
 *
 * Omitted fields keep their stored value, except that a row moving into `owned` or `destash` from
 * another status without a `quantity` has at least one bottle (exactly one out of the wishlist or the archive). On a NEW row an omitted `status` defaults to
 * `owned` (only an explicit `quantity: 0` gives `wishlist`; `defaultStatusForNewItem`,
 * decision D5a) and an omitted `quantity` from the status (one bottle when owned/destash,
 * else none), so clients that predate the status model behave as before. Nothing moves to the
 * wishlist automatically: an update without `status` keeps the stored status, and running
 * out is an explicit `status: "archived"`.
 * The clearable fields (`triedAt`, `purchasePrice`, `purchaseCurrency`) are written whenever
 * they are present in the request, including `null`; `null` also clears `rating`, `purchaseDate`,
 * `notes`, `size` and `tags`. `$14` lists which ones were sent. `$15` is the status a new row gets.
 *
 * A wishlist request that carries a scan (`captureId`) keeps an owned row's status and quantity:
 * Rapid Add offers Wishlist only for a polish that is not owned, so by now an Add got there first.
 * Without a scan it is the user moving the polish on purpose.
 *
 * With `keepHeldCount` a create on a row whose bottles the user has, owned or destash, keeps its count
 * whatever `quantity` says: the client sent the count of a polish it took for new, and only `addBottle`
 * adds to one there is (#1017). An owned polish named again is the exception: `asAnotherBottle` has added
 * the bottles typed to the count already, so the create sends that sum and no option. Either way a create
 * never lowers a count. An edit still replaces it. A wishlist or archived row holds no bottles, so there
 * the number is that of the new ones, and `addBottle` (on a create, or on an update with a save's name)
 * gives exactly one.
 *
 * Where it lives (`storagePlaceId`, #1117) is written with the row, in this statement, and only for a polish that
 * is `owned` or `destash` after it. A scan and a create (`keepPlace`) never move one the user has: they say where
 * new bottles go. A polish
 * that comes out of the wishlist or the archive is a new bottle, so without a place in the request it has none;
 * the Undo of an archive keeps the place it had.
 *
 * Archiving also records the reason as an `inventory_event` (`used_up` / `decluttered`, see
 * `planArchiveEvent`) with the status and the count there were, and `undoArchive` puts exactly those
 * back, whatever `status` and `quantity` say; they count only when the archive is older than its event
 * can be corrected. A polish that is not archived any more is left alone (a repeat of the undo). A move to
 * the wishlist records where the polish was in the same way (`recordWishlisted`), unless it is the Undo of
 * an add (`undoAdd`) or of an archive. With `undoAdd` a polish that goes back to `archived` gets no second reason
 * either: the first one is still there. For all of these the row is read under a lock first.
 *
 * A wishlist or archived row holds no bottles, whatever count it kept, so one that moves into `owned` or
 * `destash` without a number ends at exactly one. `keptIsNoCount` (an update, but not the Undo of an archive):
 * the number the row kept, sent back with that move, is no number either: a client that writes from its row
 * sends it without anyone having typed it. The edit form shows the number it saves and says so
 * (`quantityTyped`), so there any number counts.
 * Returns the inventory item id.
 */
export async function upsertInventoryItem(
  client: PoolClient,
  userId: number,
  shadeId: number,
  body: PolishUpdateRequest,
  fields: InventoryFieldsUpdate,
  options: { addBottle?: boolean; keepHeldCount?: boolean; keptIsNoCount?: boolean; keepPlace?: boolean } = {}
): Promise<{ inventoryItemId: string; status: PolishStatus; inserted: boolean } | undefined> {
  let quantity = body.quantity ?? null;
  const touchesArchive = fields.status === "archived" || fields.undoArchive;
  let previous: { inventoryItemId: string; status: PolishStatus; quantity: number } | null = null;
  if (touchesArchive || fields.status === "wishlist") {
    const { rows } = await client.query<{ inventoryItemId: string; status: PolishStatus; quantity: number }>(
      `SELECT inventory_item_id::text AS "inventoryItemId", status, quantity
       FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`,
      [userId, shadeId]
    );
    previous = rows[0] ?? null;
  }
  const previousStatus = previous?.status ?? null;
  if (fields.undoArchive && previous) {
    if (previous.status !== "archived") {
      return { inventoryItemId: previous.inventoryItemId, status: previous.status, inserted: false };
    }
    const before = await placeBeforeArchive(client, previous.inventoryItemId);
    if (before) {
      quantity = before.quantity;
      fields = { ...fields, status: before.status };
    }
  }
  await assertOwnPlace(client, userId, fields.storagePlaceId);
  const insertStatus = fields.status ?? defaultStatusForNewItem(quantity === null ? null : Number(quantity));
  const result = await client.query<{ inventoryItemId: string; status: PolishStatus; inserted: boolean }>(
    `INSERT INTO user_inventory_item
       (user_id, shade_id, quantity, notes, purchase_date, expiration_date,
        rating, tags, size_display, status, tried_at, purchase_price, purchase_currency, storage_place_id)
     VALUES ($1, $2, COALESCE($3::int, CASE WHEN $15::text IN ('owned', 'destash') THEN 1 ELSE 0 END),
             $4, $5, $6, $7, $8, $9,
             $15::text, $11::timestamptz, $12::numeric, $13::text,
             CASE WHEN $15::text IN ('owned', 'destash') THEN ${OWN_PLACE_SQL("$1", "$20")} END)
     -- The predicate makes the partial idx_user_inventory_unique_shade an arbiter too; without it two
     -- first adds at the same moment fail on that index.
     ON CONFLICT (user_id, shade_id) WHERE shade_id IS NOT NULL DO UPDATE SET
       -- Moving a wishlist or archived row (0 bottles) into the collection without a number is one bottle.
       quantity          = CASE
                             WHEN $16::boolean AND user_inventory_item.status = 'owned' THEN user_inventory_item.quantity
                             -- One more than the user has now, whatever the client last saw. A wishlist or archived row
                             -- holds no bottles, whatever count it kept: there it is the first.
                             WHEN $17::boolean THEN CASE WHEN user_inventory_item.status IN ('owned', 'destash')
                               THEN LEAST(user_inventory_item.quantity + 1, ${POLISH_MAX_QUANTITY}) ELSE 1 END
                             -- A create that found bottles the user has: its count was not made for this row.
                             WHEN $18::boolean AND user_inventory_item.status IN ('owned', 'destash')
                               THEN CASE WHEN $10::text IN ('owned', 'destash') AND user_inventory_item.status <> $10::text
                                 THEN GREATEST(user_inventory_item.quantity, 1) ELSE user_inventory_item.quantity END
                             -- Out of the wishlist or the archive with no new number: the first bottle.
                             WHEN $10::text IN ('owned', 'destash') AND user_inventory_item.status IN ('wishlist', 'archived')
                               AND ($3::int IS NULL OR ($19::boolean AND $3::int = user_inventory_item.quantity)) THEN 1
                             WHEN $3::int IS NOT NULL THEN EXCLUDED.quantity
                             WHEN $10::text IN ('owned', 'destash') AND user_inventory_item.status <> $10::text
                               THEN GREATEST(user_inventory_item.quantity, 1)
                             ELSE user_inventory_item.quantity
                           END,
       notes             = CASE WHEN 'notes' = ANY($14::text[]) OR $4 IS NOT NULL THEN EXCLUDED.notes ELSE user_inventory_item.notes END,
       -- notes / tags / size / rating / purchase_date: an explicit null in the request clears them (listed in $14).
       purchase_date     = CASE WHEN 'purchaseDate' = ANY($14::text[]) OR $5 IS NOT NULL THEN EXCLUDED.purchase_date ELSE user_inventory_item.purchase_date END,
       expiration_date   = CASE WHEN $6 IS NULL THEN user_inventory_item.expiration_date ELSE EXCLUDED.expiration_date END,
       rating            = CASE WHEN 'rating' = ANY($14::text[]) OR $7 IS NOT NULL THEN EXCLUDED.rating ELSE user_inventory_item.rating END,
       tags              = CASE WHEN 'tags' = ANY($14::text[]) OR $8 IS NOT NULL THEN EXCLUDED.tags ELSE user_inventory_item.tags END,
       size_display      = CASE WHEN 'size' = ANY($14::text[]) OR $9 IS NOT NULL THEN EXCLUDED.size_display ELSE user_inventory_item.size_display END,
       -- $16: a scan's Wishlist never takes a bottle out of the collection.
       status            = ${NEXT_STATUS_SQL},
       storage_place_id  = CASE
                             WHEN ${NEXT_STATUS_SQL} NOT IN ('owned', 'destash') THEN user_inventory_item.storage_place_id
                             -- $22: a scan or a create. The polish is on its shelf already.
                             WHEN $22::boolean AND ${PLACED_SQL("user_inventory_item")} THEN user_inventory_item.storage_place_id
                             WHEN $21::boolean THEN ${OWN_PLACE_SQL("$1", "$20")}
                             WHEN $23::boolean OR ${PLACED_SQL("user_inventory_item")} THEN user_inventory_item.storage_place_id
                           END,
       tried_at          = CASE WHEN 'triedAt' = ANY($14::text[]) THEN EXCLUDED.tried_at ELSE user_inventory_item.tried_at END,
       purchase_price    = CASE WHEN 'purchasePrice' = ANY($14::text[]) THEN EXCLUDED.purchase_price ELSE user_inventory_item.purchase_price END,
       purchase_currency = CASE WHEN 'purchaseCurrency' = ANY($14::text[]) THEN EXCLUDED.purchase_currency ELSE user_inventory_item.purchase_currency END,
       updated_at        = now()
     -- xmax is 0 only on a row this statement inserted, not on one it updated.
     RETURNING inventory_item_id::text AS "inventoryItemId", status, (xmax = 0) AS inserted`,
    [
      userId,
      shadeId,
      quantity,
      body.notes ?? null,
      body.purchaseDate ?? null,
      body.expirationDate ?? null,
      body.rating ?? null,
      body.tags && body.tags.length ? body.tags : null,
      body.size ?? null,
      fields.status ?? null,
      fields.triedAt ?? null,
      fields.purchasePrice ?? null,
      fields.purchaseCurrency ?? null,
      [...providedInventoryFields(fields), ...(["notes", "size", "tags"] as const).filter((field) => body[field] === null)],
      insertStatus,
      Boolean(body.captureId) && fields.status === "wishlist",
      options.addBottle === true,
      options.keepHeldCount === true,
      options.keptIsNoCount === true && !fields.undoArchive,
      fields.storagePlaceId ?? null,
      fields.storagePlaceId !== undefined,
      Boolean(body.captureId) || options.keepPlace === true,
      fields.undoArchive,
    ]
  );
  const row = result.rows[0];
  if (row && touchesArchive) {
    const newStatus = row.status ?? fields.status ?? previousStatus ?? insertStatus;
    // Back in the archive by the Undo of a move out of it: why it was archived is recorded already.
    const isBack = body.undoAdd === true && fields.status === "archived" && !fields.archiveReason;
    const plan: ArchiveEventPlan = isBack ? { kind: "none" } : planArchiveEvent(previousStatus, newStatus, fields);
    await applyArchiveEventPlan(client, row.inventoryItemId, previousStatus, previous?.quantity ?? null, plan);
  }
  if (row?.status === "wishlist" && previous && previous.status !== "wishlist" && !body.undoAdd && !fields.undoArchive) {
    await recordWishlisted(client, row.inventoryItemId, previous);
  }
  return row;
}

/** Whitelist of allowed sort columns to prevent SQL injection */
const SORT_COLUMNS: Record<string, string> = {
  // Owned first, then wishlist, destash, archived; catalog rows without inventory last.
  status:
    "CASE ui.status WHEN 'owned' THEN 0 WHEN 'wishlist' THEN 1 WHEN 'destash' THEN 2 WHEN 'archived' THEN 3 ELSE 4 END",
  name: "s.shade_name_canonical",
  brand: "b.name_canonical",
  finish: FINISH_SORT_SQL,
  collection: "COALESCE(s.collection, '')",
  createdAt: "COALESCE(ui.created_at, s.created_at)",
  rating: "ui.rating",
};

const POLISH_LIST_CACHE_TTL_SECONDS = 45;
const POLISH_DETAIL_CACHE_TTL_SECONDS = 90;

function getRequestOrigin(requestUrl: string): string {
  try {
    return new URL(requestUrl).origin.toLowerCase();
  } catch {
    return "unknown";
  }
}

function normalizeFilterValue(value?: string | null): string {
  return value?.trim().toLowerCase() ?? "";
}

function parseTagsFilter(tagsParam?: string | null): string[] {
  if (!tagsParam) {
    return [];
  }
  return tagsParam
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag): tag is string => tag.length > 0);
}

function canonicalizeTagsForCache(tags: string[]): string {
  if (tags.length === 0) {
    return "";
  }
  return Array.from(new Set(tags))
    .sort((a, b) => a.localeCompare(b))
    .join(",");
}

function buildPolishDetailCacheKey(userId: number, shadeId: number, requestOrigin: string): string {
  const originHash = hashCacheKey(requestOrigin.toLowerCase());
  return `polishes:detail:u:${userId}:id:${shadeId}:o:${originHash}`;
}

function buildPolishListCacheKey(
  userId: number,
  requestOrigin: string,
  payload: {
    search: string;
    brand: string;
    finish: string;
    finishes: string;
    scope: string;
    availability: string;
    status: string;
    untried: boolean;
    tags: string;
    family?: string;
    sortBy: string;
    sortOrder: "ASC" | "DESC";
    page: number;
    pageSize: number;
  }
): string {
  const originHash = hashCacheKey(requestOrigin.toLowerCase());
  const hash = hashCacheKey(JSON.stringify(payload));
  return `polishes:list:u:${userId}:o:${originHash}:h:${hash}`;
}

async function invalidateGlobalPolishCaches(): Promise<void> {
  await Promise.all([
    cacheDeleteByPrefix("polishes:list:u:"),
    cacheDeleteByPrefix("polishes:detail:u:"),
    invalidateAllCollectionStats(),
  ]);
}

export async function invalidateCatalogCaches(shadeIds: number[] = []): Promise<void> {
  await Promise.all([
    cacheDeleteByPrefix("catalog:search:"),
    ...shadeIds.map((shadeId) => cacheDelete(`catalog:shade:id:${shadeId}`)),
  ]);
}

function withReadableSwatchUrl<T extends { swatchImageUrl?: string | null; sourceImageUrls?: string[] }>(
  row: T,
  requestUrl: string
): T {
  const normalizedRow = withNormalizedFinish(row as T & { finish?: string | null });
  const swatchUrl = row.swatchImageUrl?.trim();
  if (!swatchUrl) {
    return normalizedRow as T;
  }

  const readableSourceImageUrls = Array.isArray(normalizedRow.sourceImageUrls)
    ? normalizedRow.sourceImageUrls
        .map((url) => withReadableImageUrl(url, requestUrl))
        .filter((url): url is string => Boolean(url))
    : normalizedRow.sourceImageUrls;

  return {
    ...(normalizedRow as T),
    swatchImageUrl: withReadableImageUrl(swatchUrl, requestUrl),
    sourceImageUrls: readableSourceImageUrls,
  };
}

function mapReadableSwatchUrls<T extends { swatchImageUrl?: string | null; sourceImageUrls?: string[] }>(
  rows: T[],
  requestUrl: string
): T[] {
  return rows.map((row) => withReadableSwatchUrl(row, requestUrl));
}

function withNormalizedFinish<T extends { finish?: string | null }>(row: T): T {
  if (typeof row.finish === "undefined") return row;
  const normalized = normalizeFinish(row.finish);
  if (!normalized || normalized === row.finish) return row;
  return { ...row, finish: normalized };
}

const BLOB_HOST_PATTERN = /^https?:\/\/[^/]*\.blob\./i;

function isStorageUrlProxied(url: string): boolean {
  if (BLOB_HOST_PATTERN.test(url)) {
    return true;
  }

  try {
    const parsed = new URL(url);
    if (!parsed.hostname) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if ((host === "127.0.0.1" || host === "localhost") && parsed.port === "10000") {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

/**
 * Rewrite blob URLs to signed `/api/images/{id}` capability URLs.
 *
 * - Catalog blobs (`SOURCE_IMAGE_CONTAINER`) get public `v2` ids; `ownerUserId` is ignored.
 * - A blob in the user-media container (`USER_MEDIA_CONTAINER`) gets an owner-scoped `v3` id only
 *   when `ownerUserId` is given, i.e. when the caller has verified the image_asset row belongs to
 *   the requesting user (#227). Without an owner it is omitted (null): that is the expected
 *   outcome for another user's media, so it is not logged as an error.
 * - Any other blob is omitted (null): the proxy would refuse to read it under either scope, so
 *   minting an id would only produce a dead link.
 *
 * Fails closed: if a URL cannot be signed (e.g. IMAGE_PROXY_SIGNING_KEY missing), the image is
 * omitted (null) rather than leaking the raw storage URL or failing the whole response.
 */
function withReadableImageUrl(
  imageUrl: string,
  requestUrl: string,
  options: { ownerUserId?: number } = {}
): string | null {
  const normalized = imageUrl.trim();
  if (!normalized) {
    return normalized;
  }
  if (!isStorageUrlProxied(normalized)) {
    return normalized;
  }
  try {
    if (
      options.ownerUserId !== undefined &&
      !isCatalogStorageUrl(normalized) &&
      !isUserMediaStorageUrl(normalized)
    ) {
      return null;
    }
    return toImageProxyUrl(
      requestUrl,
      normalized,
      options.ownerUserId !== undefined ? { ownerUserId: options.ownerUserId } : undefined
    );
  } catch (error) {
    if (error instanceof ImageProxyScopeError) {
      // Non-catalog media the caller does not own: omit it silently.
      return null;
    }
    console.error(
      `[polishes] Omitting image: failed to build signed image proxy URL (${
        error instanceof Error ? error.message : String(error)
      })`
    );
    return null;
  }
}

/**
 * GET /api/polishes/export?format=csv|json[&status=owned,wishlist] — download the caller's
 * collection (issue #264). Every inventory row of the caller (all statuses unless `status` is
 * given); SQL is scoped by `ui.user_id = $1`. See lib/collection-export.ts.
 */
async function exportCollection(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("GET /api/polishes/export");
  const url = new URL(request.url);
  let format: CollectionExportFormat;
  let statusFilter: PolishStatus[];
  try {
    format = parseExportFormat(url.searchParams.get("format"));
    statusFilter = parseStatusFilter(url.searchParams.get("status"));
  } catch (error) {
    if (error instanceof CollectionExportRequestError || error instanceof InventoryValidationError) {
      return { status: 400, jsonBody: { error: error.message } };
    }
    throw error;
  }

  try {
    const built = await buildCollectionExport({
      queryFn: query,
      userId,
      format,
      statusFilter,
    });
    trackEvent("polish.collection_export", {
      format,
      itemCount: built.itemCount,
      statusFilter: statusFilter.join(","),
    });
    return {
      status: 200,
      headers: {
        "Content-Type": built.contentType,
        "Content-Disposition": `attachment; filename="${built.filename}"`,
        // Private, per-user data: never stored by browsers or shared caches.
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        // Lets the web app read the server's filename on a cross-origin fetch.
        "Access-Control-Expose-Headers": "Content-Disposition",
      },
      body: built.body,
    };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to export collection", "polishes.export");
  }
}

async function getPolishes(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  const id = request.params.id;

  // `/api/polishes/export` shares the `polishes/{id?}` route template, so it is dispatched here
  // rather than registered separately (a literal route next to `{id?}` relies on host route
  // precedence; dispatching keeps it unambiguous).
  if (id === "export") {
    return exportCollection(request, context, userId);
  }
  // For the same reason.
  if (id === "ids") {
    context.log("GET /api/polishes/ids");
    return listPolishRows(request, context, userId, "ids");
  }

  context.log("GET /api/polishes");

  const requestOrigin = getRequestOrigin(request.url);

  // Single polish by shade id
  if (id) {
    try {
      const shadeId = parseIdText(id);
      if (shadeId === null) {
        return { status: 400, jsonBody: { error: "Invalid polish id" } };
      }
      const detailCacheKey = buildPolishDetailCacheKey(userId, shadeId, requestOrigin);
      const cachedPolish = await cacheGetJson<Record<string, unknown>>(detailCacheKey);
      if (cachedPolish) {
        return { status: 200, jsonBody: cachedPolish };
      }

      const result = await query<Polish>(
        `${POLISH_SELECT}
         WHERE s.shade_id = $2
           AND ${POLISH_VISIBLE_SQL}`,
        [userId, shadeId]
      );

      if (result.rows.length === 0) {
        return { status: 404, jsonBody: { error: "Polish not found" } };
      }

      const imagesResult = await query<{
        storageUrl: string;
        ownerType: string | null;
        ownerId: string | number | null;
      }>(
        `SELECT ia.storage_url AS "storageUrl", ia.owner_type AS "ownerType", ia.owner_id AS "ownerId"
         FROM swatch sw
         JOIN image_asset ia ON ia.image_id = sw.image_id_original
         WHERE sw.shade_id = $1
         ORDER BY COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id DESC`,
        [shadeId]
      );

      const sourceImageUrls = Array.from(
        new Set(
          imagesResult.rows
            .filter((r) => typeof r.storageUrl === "string" && r.storageUrl.trim().length > 0)
            .map((r) =>
              // Private media is minted owner-scoped only for image_asset rows the caller owns.
              withReadableImageUrl(r.storageUrl, request.url, {
                ownerUserId:
                  r.ownerType === "user" && Number(r.ownerId) === Number(userId) ? Number(userId) : undefined,
              })
            )
            .filter((url): url is string => Boolean(url))
        )
      );

      // "Buy from brand" link (#267): validated stored product URL, absent when none.
      const [polishWithBuyUrl] = await withBuyUrls([result.rows[0]], (row) => row.id);
      const responseBody = withReadableSwatchUrl(
        {
          ...polishWithBuyUrl,
          sourceImageUrls: sourceImageUrls.length > 0 ? sourceImageUrls : undefined,
        },
        request.url
      );

      await cacheSetJson(detailCacheKey, responseBody, POLISH_DETAIL_CACHE_TTL_SECONDS);

      return {
        status: 200,
        jsonBody: responseBody,
      };
    } catch (error: any) {
      return internalServerError(context, error, "Failed to fetch polish", "polishes.get");
    }
  }

  return listPolishRows(request, context, userId, "page");
}

/** The ids of everything a list finds, in its order: the page query without its columns and without pages. */
async function readPolishIds(
  parts: { where: string; orderBy: string; joins: string; distance?: { sql: string } },
  params: Array<number | string | string[]>,
  limit: number
): Promise<PolishIdsResponse> {
  const distance = parts.distance ? `, ${parts.distance.sql} AS "colorDistance"` : "";
  const { rows } = await query<{ id: string; totalCount: string }>(
    `SELECT s.shade_id::text AS id, COUNT(*) OVER() AS "totalCount"${distance}
     FROM shade s${POLISH_JOINS}${parts.joins}
     WHERE ${parts.where}
     ORDER BY ${parts.orderBy}
     LIMIT $${params.length + 1}`,
    [...params, limit]
  );
  return { ids: rows.map((row) => row.id), total: rows.length > 0 ? parseInt(rows[0].totalCount, 10) : 0 };
}

/**
 * The polish list. `page`: `GET /api/polishes`. `ids`: `GET /api/polishes/ids`, the ids of everything the same
 * filters find (#1134). One function reads the filters for both, so the two never mean different polishes.
 */
async function listPolishRows(
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  answer: "page" | "ids"
): Promise<HttpResponseInit> {
  const requestOrigin = getRequestOrigin(request.url);
  try {
    const url = new URL(request.url);

    const search = searchText(url.searchParams.get("search"));
    const brandFilter = url.searchParams.get("brand");
    const finishFilter = url.searchParams.get("finish");
    const finishesParam = url.searchParams.get("finishes");
    const scope = url.searchParams.get("scope");
    const availability = url.searchParams.get("availability") || url.searchParams.get("avail");
    let statusFilter: PolishStatus[];
    let untriedOnly: boolean;
    try {
      statusFilter = parseStatusFilter(url.searchParams.get("status"));
      untriedOnly = parseBooleanFlag("untried", url.searchParams.get("untried"));
    } catch (error) {
      if (error instanceof InventoryValidationError) {
        return { status: 400, jsonBody: { error: error.message } };
      }
      throw error;
    }
    const tagsParam = url.searchParams.get("tags");
    const sortBy = url.searchParams.get("sortBy")?.trim() || "createdAt";
    const sortOrder = url.searchParams.get("sortOrder")?.toUpperCase() === "ASC" ? "ASC" : "DESC";
    const page = parsePagingNumber(url.searchParams.get("page"), 1);
    const pageSize = parsePagingNumber(url.searchParams.get("pageSize"), 50, 250);
    const offset = (page - 1) * pageSize;
    const normalizedSearch = normalizeFilterValue(search);
    const normalizedBrandFilter = normalizeFilterValue(brandFilter);
    const normalizedFinishFilter = normalizeFinish(finishFilter) ?? "";
    const parsedFinishesFilter = parseTagsFilter(finishesParam).map((value) => value.toLowerCase());
    const normalizedScope = normalizeFilterValue(scope);
    const normalizedAvailability = normalizeFilterValue(availability);
    const parsedTags = parseTagsFilter(tagsParam);
    const familyFilter = parseColorFamilyFilter(url.searchParams);
    if (!familyFilter.ok) {
      return { status: 400, jsonBody: { error: familyFilter.error } };
    }
    const categoryFilter = parseProductCategoryFilter(url.searchParams);
    if (!categoryFilter.ok) {
      return { status: 400, jsonBody: { error: categoryFilter.error } };
    }
    const toneFilter = parseToneFilter(url.searchParams);
    if (!toneFilter.ok) {
      return { status: 400, jsonBody: { error: toneFilter.error } };
    }
    const gapFilter = parseGapSquareFilter(url.searchParams);
    if (!gapFilter.ok) {
      return { status: 400, jsonBody: { error: gapFilter.error } };
    }
    const placeParam = url.searchParams.get("place");
    const placeFilter = parsePlaceFilter(placeParam);
    if (placeParam && !placeFilter) {
      return { status: 400, jsonBody: { error: "place must be the id of a place, or none" } };
    }
    const nearHexFilter = parseNearHexFilter(url.searchParams);
    if (!nearHexFilter.ok) {
      return { status: 400, jsonBody: { error: nearHexFilter.error } };
    }
    const withinFilter = parseWithinFilter(url.searchParams, nearHexFilter.targets.length > 0);
    if (!withinFilter.ok) {
      return { status: 400, jsonBody: { error: withinFilter.error } };
    }
    const listCacheKey = buildPolishListCacheKey(userId, requestOrigin, {
      search: normalizedSearch,
      brand: normalizedBrandFilter,
      finish: normalizedFinishFilter,
      finishes: canonicalizeTagsForCache(parsedFinishesFilter),
      scope: normalizedScope,
      availability: normalizedAvailability,
      status: statusFilter.join(","),
      untried: untriedOnly,
      tags: canonicalizeTagsForCache(parsedTags),
      // Only present when filtering so existing cache keys are unchanged.
      ...(familyFilter.families.length > 0 ? { family: familyFilter.families.join(",") } : {}),
      ...(categoryFilter.categories.length > 0 ? { category: categoryFilter.categories.join(",") } : {}),
      ...(toneFilter.tone ? { tone: toneFilter.tone } : {}),
      ...(gapFilter.square ? { gap: gapFilter.square } : {}),
      ...(placeFilter ? { place: placeFilter } : {}),
      ...(nearHexFilter.targets.length > 0 ? { nearHex: nearHexFilter.targets.join(",") } : {}),
      ...(withinFilter.within !== null ? { within: withinFilter.within } : {}),
      sortBy,
      sortOrder,
      page,
      pageSize,
    });
    // Ids are read every time: what is done with them is done to all of them.
    const cachedList = answer === "page" ? await cacheGetJson<PolishListResponse>(listCacheKey) : null;
    if (cachedList) {
      return {
        status: 200,
        jsonBody: cachedList,
      };
    }

    const conditions: string[] = [POLISH_VISIBLE_SQL];
    const params: Array<number | string | string[]> = [userId];
    let paramIndex = 2;

    // A search by color finds a thermal by either of its colors, once (#1070).
    const extraColorJoin = nearHexFilter.targets.length > 0 ? EXTRA_COLOR_JOIN_SQL : "";
    if (withinFilter.within !== null) {
      const distance = buildNearHexDistanceSql(nearHexFilter.targets, paramIndex, { extraColors: true });
      paramIndex += distance.params.length;
      conditions.push(`${distance.sql} <= $${paramIndex}::float8`);
      params.push(...distance.params, withinFilter.within);
      paramIndex++;
    }

    const searchFilter = buildPolishSearchSql(normalizedSearch, paramIndex);
    if (searchFilter) {
      conditions.push(searchFilter.sql);
      params.push(...searchFilter.params);
      paramIndex += searchFilter.params.length;
    }

    if (normalizedBrandFilter) {
      // The filter value is lower-cased, so the stored name ("ILNP") must be too (#801).
      conditions.push(`LOWER(TRIM(b.name_canonical)) = $${paramIndex}`);
      params.push(normalizedBrandFilter);
      paramIndex++;
    }

    const finishFilterGroups: string[][] = [];
    if (normalizedFinishFilter) {
      finishFilterGroups.push([normalizedFinishFilter]);
    }
    if (parsedFinishesFilter.length > 0) {
      finishFilterGroups.push(parsedFinishesFilter);
    }
    if (finishFilterGroups.length > 0) {
      const catalog = await loadFinishCatalog();
      for (const group of finishFilterGroups) {
        const canonicalValues = canonicalizeFinishes(group, catalog);
        const legacyValues = Array.from(
          new Set([...group, ...canonicalValues, ...(canonicalValues.includes("creme") ? ["cream"] : [])])
        );
        conditions.push(finishFilterSql(`$${paramIndex}`, `$${paramIndex + 1}`));
        params.push(canonicalValues, legacyValues);
        paramIndex += 2;
      }
    }

    // Ownership comes from the inventory status (never from quantity). A NULL ui.status (no
    // inventory row) never matches a status condition.
    if (normalizedScope === "collection") {
      conditions.push(`ui.status = 'owned'`);
    } else if (normalizedScope === "catalog") {
      conditions.push(`s.status = 'active' AND s.product_category <> 'accessory'`);
    }

    // Legacy `availability` alias for the status filter.
    if (normalizedAvailability === "owned") {
      conditions.push(`ui.status = 'owned'`);
    } else if (normalizedAvailability === "wishlist") {
      conditions.push(`ui.status = 'wishlist'`);
    } else if (normalizedAvailability === "not-owned") {
      conditions.push(NOT_OWNED_SQL);
    }

    if (statusFilter.length > 0) {
      conditions.push(`ui.status = ANY($${paramIndex}::text[])`);
      params.push(statusFilter);
      paramIndex++;
    }

    if (untriedOnly) {
      conditions.push(UNTRIED_SQL);
    }

    if (parsedTags.length > 0) {
      conditions.push(`ui.tags @> $${paramIndex}`);
      params.push(parsedTags);
      paramIndex++;
    }

    // Color family (#103): shade.color_family is a generated column, so this is a plain indexed
    // WHERE clause and COUNT(*) OVER() / the fallback count stay correct.
    if (familyFilter.families.length > 0) {
      conditions.push(`s.color_family = ANY($${paramIndex}::text[])`);
      params.push(familyFilter.families);
      paramIndex++;
    }

    // Product category (#349): default is every category (the collection table shows coats and
    // toppers too; accessories only to holders, via POLISH_VISIBLE_SQL).
    if (categoryFilter.categories.length > 0) {
      conditions.push(`s.product_category = ANY($${paramIndex}::text[])`);
      params.push(categoryFilter.categories);
      paramIndex++;
    }

    if (toneFilter.tone) {
      conditions.push(TONE_SQL[toneFilter.tone]);
    }

    // One square of the Gap Map (hue family and lightness band of the display hex).
    if (gapFilter.square) {
      conditions.push(`${GAP_SQUARE_SQL} = $${paramIndex}`);
      params.push(gapFilter.square);
      paramIndex++;
    }

    // Where it lives (#1117). Of polishes the user has only: an archived one is in no bin. `ui` is the
    // caller's own row, so another user's place id finds nothing.
    if (placeFilter) {
      conditions.push(PLACED_SQL("ui"));
      if (placeFilter === NO_PLACE) {
        conditions.push(`ui.storage_place_id IS NULL`);
      } else {
        conditions.push(`ui.storage_place_id = $${paramIndex}::bigint`);
        params.push(placeFilter);
        paramIndex++;
      }
    }

    const sortColumn = Object.hasOwn(SORT_COLUMNS, sortBy) ? SORT_COLUMNS[sortBy] : SORT_COLUMNS.createdAt;
    const whereClause = conditions.length > 0 ? conditions.join(" AND ") : "TRUE";

    // `nearHex` replaces sortBy/sortOrder: shades with a measured hex (vendor/detected) first,
    // then estimated name-only hexes, then shades without a usable hex (NEAR_HEX_TIER_SQL); within
    // a tier nearest color first (OKLAB, by the nearer of a thermal's two), shade id as the stable
    // tiebreak, distance returned as colorDistance and an extra color that matched as colorDistanceRole.
    let distance: ReturnType<typeof buildNearHexDistanceSql> | undefined;
    // The id settles ties, so a row is never on two pages or on none.
    let orderBy = `${sortColumn} ${sortOrder} NULLS LAST, s.shade_id ${sortOrder}`;
    const distanceParams: number[] = [];
    if (nearHexFilter.targets.length > 0) {
      distance = buildNearHexDistanceSql(nearHexFilter.targets, paramIndex, { extraColors: true });
      orderBy = `${NEAR_HEX_TIER_SQL} ASC, "colorDistance" ASC NULLS LAST, s.shade_id ASC`;
      distanceParams.push(...distance.params);
      paramIndex += distance.params.length;
    }

    if (answer === "ids") {
      const limit = parsePagingNumber(url.searchParams.get("limit"), POLISH_IDS_MAX, POLISH_IDS_MAX);
      const parts = { where: whereClause, orderBy, joins: extraColorJoin, distance };
      return { status: 200, jsonBody: await readPolishIds(parts, [...params, ...distanceParams], limit) };
    }

    const result = await query<Polish & { totalCount: string }>(
      buildPolishPageSql({
        where: whereClause,
        orderBy,
        limitSql: `LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
        joins: extraColorJoin,
        distance,
      }),
      [...params, ...distanceParams, pageSize, offset]
    );

    let total: number;
    if (result.rows.length > 0) {
      total = parseInt(result.rows[0].totalCount, 10);
    } else if (offset === 0) {
      total = 0;
    } else {
      // Page past the end: the window count is unavailable, fall back to an explicit count.
      const countResult = await query(
        `SELECT COUNT(*) AS total
         FROM shade s
         JOIN brand b ON s.brand_id = b.brand_id
         LEFT JOIN user_inventory_item ui
           ON ui.shade_id = s.shade_id
          AND ui.user_id = $1${extraColorJoin}
         WHERE ${whereClause}`,
        params
      );
      total = parseInt(countResult.rows[0].total, 10);
    }

    const polishes = await withBuyUrls(
      result.rows.map(({ totalCount: _totalCount, ...polish }) => polish as Polish),
      (polish) => polish.id
    );

    const responseBody = {
      polishes: mapReadableSwatchUrls(polishes, request.url),
      total,
      page,
      pageSize,
    } as PolishListResponse;

    await cacheSetJson(listCacheKey, responseBody, POLISH_LIST_CACHE_TTL_SECONDS);

    return {
      status: 200,
      jsonBody: responseBody,
    };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to fetch polishes", "polishes.list");
  }
}

/**
 * After the create transaction committed: the session is matched, so its frame blobs are no longer
 * needed. Best effort; a failure is logged and the hourly sweep releases whatever is left.
 */
async function releaseCreatedCaptureFrames(
  context: InvocationContext,
  input: { sessionId: number; userId: number; captureId: string }
): Promise<void> {
  const warn = (message: string, error?: unknown) => {
    context.warn(`${message}${error ? `: ${error instanceof Error ? error.message : String(error)}` : ""}`);
    if (error) trackException(error, { area: "polishes", stage: "release-capture-frames" });
  };
  try {
    const mediaContainer = userMediaContainer();
    await releaseCaptureFrames(input, {
      query,
      deleteBlob: (storageUrl) => deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
      warn,
    });
  } catch (error) {
    warn("capture frame release failed", error);
  }
}

async function isPrivateShade(shadeId: number): Promise<boolean> {
  const result = await query<{ status: string }>(`SELECT status FROM shade WHERE shade_id = $1`, [shadeId]);
  return result.rows[0]?.status === "user_submitted";
}

async function createPolish(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("POST /api/polishes");

  try {
    const rawBody = await readJsonObject(request);
    let body: PolishCreateRequest;
    let inventoryFields: InventoryFieldsUpdate;
    try {
      body = parsePolishBody(rawBody);
      inventoryFields = parseInventoryFields(body);
    } catch (error) {
      if (error instanceof InventoryValidationError) {
        return { status: 400, jsonBody: { error: error.message } };
      }
      throw error;
    }
    const adoptingExistingShade = typeof body.shadeId === "string" && body.shadeId.trim().length > 0;

    if (!adoptingExistingShade && (!body.brand?.trim() || !body.name?.trim())) {
      return { status: 400, jsonBody: { error: "Either shadeId or brand + name are required" } };
    }

    const shadeIdFromBody = adoptingExistingShade ? parseIdText(body.shadeId!.trim()) : null;
    if (adoptingExistingShade && shadeIdFromBody === null) {
      return { status: 400, jsonBody: { error: "Invalid shadeId" } };
    }

    // Adopting by id: another user's private user_submitted shade is indistinguishable from a missing one.
    let adoptedShade: { ownSubmitted: boolean } | null = null;
    if (adoptingExistingShade) {
      adoptedShade = await getVisibleShade(shadeIdFromBody!, userId);
      if (!adoptedShade) {
        return { status: 404, jsonBody: { error: "Shade not found" } };
      }
    }

    // Rapid Add's unknown-barcode path sends the scanned code along (#21): remembered for the
    // caller only, never written to the shared catalog.
    let scannedBarcode: NormalizedGtin | null = null;
    if (body.barcode !== undefined && body.barcode !== null && body.barcode !== "") {
      scannedBarcode = normalizeGtin(body.barcode, body.barcodeFormat);
      if (!scannedBarcode) {
        return { status: 400, jsonBody: { error: "barcode must be a valid EAN/UPC barcode" } };
      }
      if (!scannedBarcode.checkDigitValid) {
        trackEvent("polish.barcode_bad_check_digit", { gtin: scannedBarcode.gtin });
      }
    }

    // The bottle flow's one-tap create sends its capture session along: validated before any query.
    let captureId: string | null = null;
    if (body.captureId !== undefined && body.captureId !== null && body.captureId !== "") {
      if (typeof body.captureId !== "string" || !isValidUuid(body.captureId)) {
        return { status: 400, jsonBody: { error: "captureId must be a valid UUID" } };
      }
      captureId = body.captureId;
    }

    const finishUpdate = requestCarriesFinishData(body)
      ? resolveRequestedFinishes(body, await loadFinishCatalog())
      : undefined;

    let capturedSessionId: number | null = null;
    let capturedGtin: NormalizedGtin | null = null;
    let endedScan: EndedCaptureSession | null = null;
    const { shadeId, alreadySaved, alreadyHeld, anotherBottle, movedFrom } = await transaction(async (client) => {
      let session: LockedCaptureSession | null = null;
      if (captureId) {
        // First, before any other row (`lockCaptureSession`): a create that finds the scan
        // saved, by any route, returns that polish.
        session = await lockCaptureSession(client, { userId, captureId });
        if (!session) throw new CaptureSessionNotFoundError();
        if (session.status === "cancelled") throw new CaptureSessionStateError();
        capturedSessionId = session.id;
        const savedShadeId = await findSavedShade(client, session, userId);
        if (savedShadeId !== null) return { shadeId: savedShadeId, alreadySaved: true, alreadyHeld: true, anotherBottle: false, movedFrom: null };
      }

      if (shadeIdFromBody === null) await lockPolishCreates(client, userId);
      const resolvedShadeId =
        shadeIdFromBody ??
        (await findHeldShadeByName(
          client,
          userId,
          body.brand!,
          body.name!,
          finishesNamed(body, finishUpdate)
        )) ??
        (await findOrCreateShade(
          client,
          userId,
          await catalogBrandName(client, userId, body.brand!),
          body.name!.trim(),
          primaryFinishForRequest(body, finishUpdate),
          body.collection,
          { colorName: body.color, vendorHex: body.vendorHex, detectedHex: body.detectedHex, nameHex: body.nameHex },
          finishUpdate,
          { matchCatalogName: true }
        ));

      if (adoptingExistingShade) {
        // Adopting never writes a shared catalog shade; only the caller's own submission
        // takes corrections (same rule as PUT).
        await applyShadeFinishUpdate(client, resolvedShadeId, finishUpdate, adoptedShade!.ownSubmitted);
        await applyShadeColorUpdate(
          client,
          resolvedShadeId,
          { colorName: body.color, vendorHex: body.vendorHex, detectedHex: body.detectedHex, nameHex: body.nameHex },
          adoptedShade!.ownSubmitted
        );
      }

      const before = session ? await readSavedRow(client, userId, resolvedShadeId) : null;
      const heldStatus = await readHeldStatus(client, userId, resolvedShadeId);
      // With a scan, nothing is saved for it: `findSavedShade` has just looked, under the scan's lock.
      const settled = settleRetry(body, { knownUnsaved: session !== null });
      const add: NamedAdd = adoptingExistingShade
        ? { body: settled, fields: inventoryFields, owned: false, added: 0 }
        : await asAnotherBottle(client, userId, resolvedShadeId, settled, inventoryFields);
      const anotherBottle = add.added > 0;
      const saved = await upsertInventoryItem(client, userId, resolvedShadeId, add.body, add.fields, {
        // An owned polish named again: `add` carries its whole count already, made under the row's lock.
        addBottle: settled.addBottle && !add.owned,
        keepHeldCount: !add.owned,
        keepPlace: true,
      });
      // A re-added polish picks its wear stats back up from the mani log (#269).
      await recomputeWearStats(client, userId, [resolvedShadeId], { fillTriedAt: false });
      let sessionGtin: NormalizedGtin | null = null;
      if (captureId && session) {
        sessionGtin = await markCaptureSessionCreatedShade(client, session, { userId, shadeId: resolvedShadeId });
        const recorded = await recordCaptureOutcome(client, {
          userId,
          captureId,
          outcome: captureOutcomeForStatus(saved?.status),
        });
        endedScan = recorded?.ended ?? null;
      }
      // A barcode in the body wins over the one the session scanned; one INSERT either way.
      const learnedGtin = scannedBarcode ?? sessionGtin;
      if (session) {
        const barcode = learnedGtin ? await readLearnedBarcode(client, userId, learnedGtin.gtin) : null;
        await recordSaveUndo(client, { session, userId, shadeId: resolvedShadeId, before, barcode });
      }
      if (learnedGtin) {
        await rememberUserShadeBarcode(client, {
          userId,
          shadeId: resolvedShadeId,
          gtin: learnedGtin,
          captureSessionId: session?.id ?? null,
        });
      }
      capturedGtin = learnedGtin;

      const movedFrom = heldStatus !== null && saved && saved.status !== heldStatus ? heldStatus : null;
      return { shadeId: resolvedShadeId, alreadySaved: false, alreadyHeld: saved?.inserted === false, anotherBottle, movedFrom };
    });

    reportScanEnded(endedScan);
    if (captureId && capturedSessionId !== null) {
      await releaseCreatedCaptureFrames(context, { sessionId: capturedSessionId, userId, captureId });
      if (!alreadySaved) {
        trackEvent("capture.shade_created", { captureId, shadeId, hadBarcode: Boolean(capturedGtin) });
      }
    }

    const created = await query<Polish>(
      `${POLISH_SELECT}
       WHERE s.shade_id = $2`,
      [userId, shadeId]
    );

    if (created.rows.length === 0) {
      return { status: 500, jsonBody: { error: "Created polish not found" } };
    }
    // Asked of the shade itself: a private polish can also be held by someone who did not create it.
    const saved: PolishSaved = {
      as: (await isPrivateShade(shadeId)) ? "private" : "catalog",
      alreadyHeld,
      ...(anotherBottle ? { anotherBottle } : {}),
      ...(movedFrom ? { movedFrom } : {}),
    };

    await Promise.all([
      invalidatePolishCachesForUser(userId, [shadeId]),
      invalidateCatalogCaches([shadeId]),
    ]);

    if (!alreadySaved) {
      trackEvent("polish.created", {
        shadeId,
        userId,
        source: adoptingExistingShade ? "existing_shade" : "new_shade",
        hasFinish: Boolean(body.finish) || Boolean(finishUpdate?.values.length),
        finishCount: finishUpdate?.values.length ?? 0,
        hasCollection: Boolean(body.collection),
      });
    }

    return {
      status: 201,
      jsonBody: { ...withReadableSwatchUrl(created.rows[0], request.url), saved } satisfies PolishCreateResponse,
    };
  } catch (error: any) {
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    const placeAnswer = storagePlaceAnswer(error);
    if (placeAnswer) return placeAnswer;
    if (error instanceof CaptureSessionStateError) {
      return { status: 409, jsonBody: { error: "Capture session is cancelled" } };
    }
    if (error instanceof RequestBodyError) {
      return { status: error.status, jsonBody: { error: error.message } };
    }
    return internalServerError(context, error, "Failed to create polish", "polishes.create");
  }
}

/**
 * GET /api/polishes-held?brand=&name=[&finishes=a,b][&finish=] — the polish on the caller's list that an add with
 * these words would take, or null (#1127). The add forms ask before they offer another bottle: they cannot tell
 * themselves, as the rule reads the brand's other spellings and the rows that are not owned. Reads only.
 */
async function getHeldPolish(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("GET /api/polishes-held");

  const params = new URL(request.url).searchParams;
  const brand = params.get("brand")?.trim() ?? "";
  const name = params.get("name")?.trim() ?? "";
  if (!brand || !name) return { status: 400, jsonBody: { error: "brand and name are required" } };

  try {
    const named = { finish: params.get("finish") || undefined, finishes: params.get("finishes")?.split(",") };
    const finishUpdate = requestCarriesFinishData(named)
      ? resolveRequestedFinishes(named, await loadFinishCatalog())
      : undefined;
    const shadeId = await findHeldShadeByName({ query }, userId, brand, name, finishesNamed(named, finishUpdate));
    const answer: HeldPolishResponse = { polish: shadeId === null ? null : await readPolish(request, userId, shadeId) };
    return { status: 200, jsonBody: answer };
  } catch (error) {
    context.error("Error looking up a held polish:", error);
    return { status: 500, jsonBody: { error: "Failed to look up the polish" } };
  }
}

async function updatePolish(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("PUT /api/polishes");

  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "Polish id is required" } };
  }

  const shadeId = parseIdText(id);
  if (shadeId === null) {
    return { status: 400, jsonBody: { error: "Invalid polish id" } };
  }

  try {
    const rawBody = await readJsonObject(request);
    let body: PolishUpdateRequest;
    let inventoryFields: InventoryFieldsUpdate;
    let expected: PolishExpectation | undefined;
    try {
      body = parsePolishBody(rawBody);
      inventoryFields = parseInventoryFields(body);
      expected = parseExpectation(body.expected);
    } catch (error) {
      if (error instanceof InventoryValidationError) {
        return { status: 400, jsonBody: { error: error.message } };
      }
      throw error;
    }
    // Rapid Add's Add / wishlist on a verdict sends the scan's session along, so its outcome is
    // saved with the inventory row it is about.
    const captureId = body.captureId || null;
    if (captureId !== null && (typeof captureId !== "string" || !isValidUuid(captureId))) {
      return { status: 400, jsonBody: { error: "captureId must be a valid UUID" } };
    }
    // The review pass of inventory mode names each save, so a lost one can be sent again or taken back (#533).
    const saveId = (body.saveId || null) as unknown;
    if (saveId !== null && (typeof saveId !== "string" || !isValidUuid(saveId) || captureId === null)) {
      return { status: 400, jsonBody: { error: "saveId must be a valid UUID, sent with captureId" } };
    }

    const finishUpdate = requestCarriesFinishData(body)
      ? resolveRequestedFinishes(body, await loadFinishCatalog())
      : undefined;

    // Updating by id (no brand + name): the target must be visible to the caller.
    let targetShade: { ownSubmitted: boolean } | null = null;
    let renameOwnShadeTo: { brand: string; name: string } | null = null;
    if (!(body.brand && body.name)) {
      targetShade = await getVisibleShade(shadeId, userId);
      if (!targetShade) {
        return { status: 404, jsonBody: { error: "Polish not found" } };
      }
    } else {
      // Brand + name unchanged: edit the URL's shade in place. Resolving by identity would key
      // the lookup on the requested primary finish, so a finish-only edit could land on (or
      // create) a different shade and leave the original inventory item behind.
      const visible = await getVisibleShade(shadeId, userId);
      if (visible && visible.brand === body.brand && visible.shadeName === body.name) {
        targetShade = visible;
      } else if (visible?.ownSubmitted) {
        // A changed brand or name on the caller's own private shade renames that row in place
        // (the id and every row hanging off it stay); a collision answers 409 below.
        targetShade = visible;
        renameOwnShadeTo = { brand: body.brand, name: body.name };
      }
    }
    const resolveByIdentity = targetShade === null;

    let updatedShadeId: number;
    let endedScan: EndedCaptureSession | null = null;
    try {
      updatedShadeId = await retryDeadlocks(() => transaction(async (client) => {
      // First, before any other row (`lockCaptureSession`), so saves of one scan run one after the
      // other. Not the caller's session: 404, as create does. A repeat needs no special answer: the
      // save sets the row and does not count up.
      const session = captureId ? await lockCaptureSession(client, { userId, captureId }) : null;
      if (captureId && !session) throw new CaptureSessionNotFoundError();
      let targetShadeId = shadeId;

      if (renameOwnShadeTo) {
        await renameOwnShade(client, userId, shadeId, renameOwnShadeTo.brand, renameOwnShadeTo.name);
      }

      if (resolveByIdentity && body.brand && body.name) {
        targetShadeId = await findOrCreateShade(
          client,
          userId,
          body.brand,
          body.name,
          primaryFinishForRequest(body, finishUpdate),
          body.collection,
          { colorName: body.color, vendorHex: body.vendorHex, detectedHex: body.detectedHex, nameHex: body.nameHex },
          finishUpdate
        );
      } else {
        // Editing the URL's shade in place: a shared catalog shade is never written; only the
        // caller's own submission takes finish/color corrections.
        await applyShadeFinishUpdate(client, targetShadeId, finishUpdate, targetShade!.ownSubmitted);
        await applyShadeColorUpdate(
          client,
          targetShadeId,
          { colorName: body.color, vendorHex: body.vendorHex, detectedHex: body.detectedHex, nameHex: body.nameHex },
          targetShade!.ownSubmitted
        );
        await applyShadeCollectionUpdate(client, targetShadeId, body.collection, targetShade!.ownSubmitted);
      }

      const review =
        captureId && saveId ? await prepareReviewSave(client, { userId, captureId, saveId, shadeId: targetShadeId }) : null;
      if (review?.repeat) return targetShadeId;

      // The polish the client read, also when a new name makes this another one.
      if (expected) await assertAsExpected(client, userId, shadeId, expected);

      // Only a status or a quantity puts a polish in the collection. A note, rating or tag is about one
      // that is there already: saving one must not bring back a polish deleted on another device. Nor
      // must the Undo of its archive.
      if ((inventoryFields.status === undefined && body.quantity == null) || inventoryFields.undoArchive) {
        const held = await client.query(
          `SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`,
          [userId, targetShadeId]
        );
        if (held.rows.length === 0) throw new NotInCollectionError();
      }

      const before = session ? await readSavedRow(client, userId, targetShadeId) : null;
      const saved = await upsertInventoryItem(client, userId, targetShadeId, body, inventoryFields, {
        // Only for a named save: sending any other update again would count again.
        addBottle: review !== null && body.addBottle,
        keptIsNoCount: body.quantityTyped !== true,
      });
      if (!saved?.inventoryItemId) {
        throw new Error("Inventory upsert failed");
      }
      // On no list when it was read, and added by another request before this one wrote.
      if (expected?.status === null && targetShadeId === shadeId && !saved.inserted) throw new PolishChangedError();
      // wear_count / last_worn_at are derived from the mani log (#269); tried_at is left as sent.
      await recomputeWearStats(client, userId, [targetShadeId], { fillTriedAt: false });
      if (captureId) {
        // An edit that neither sets the status nor adds the polish ends no scan.
        const endsScan = inventoryFields.status !== undefined || saved.inserted;
        const recorded = await recordCaptureOutcome(client, {
          userId,
          captureId,
          outcome: endsScan ? captureOutcomeForStatus(saved.status) : null,
        });
        endedScan = recorded?.ended ?? null;
        if (session && endsScan) await recordSaveUndo(client, { session, userId, shadeId: targetShadeId, before });
        if (endsScan && saved.status === "owned") {
          await client.query(RECORD_ADDED_SHADE_SQL, [captureId, userId, targetShadeId]);
        }
        if (review && saveId) {
          const { before } = review;
          const { inventoryItemId, inserted } = saved;
          await recordReviewSave(client, { userId, captureId, saveId, shadeId: targetShadeId, before, inventoryItemId, inserted });
        }
      }

      return targetShadeId;
      }));
    } catch (error) {
      if (error instanceof NotInCollectionError) {
        return { status: 404, jsonBody: { error: "This polish is no longer in your collection" } };
      }
      if (error instanceof PolishChangedError) return await polishChangedAnswer(request, userId, shadeId, error);
      if (error instanceof ShadeIdentityTakenError) {
        const taken: ShadeIdentityTakenResponse = {
          error: "Another shade already has that name",
          code: "shade_identity_taken",
          existingShadeId: String(error.existingShadeId),
        };
        return { status: 409, jsonBody: taken };
      }
      throw error;
    }

    reportScanEnded(endedScan);

    const fullResult = await query<Polish>(
      `${POLISH_SELECT}
       WHERE s.shade_id = $2`,
      [userId, updatedShadeId]
    );

    if (fullResult.rows.length === 0) {
      return { status: 500, jsonBody: { error: "Failed to load polish after update" } };
    }

    await Promise.all([
      invalidatePolishCachesForUser(userId, [shadeId, updatedShadeId]),
      invalidateCatalogCaches([updatedShadeId]),
    ]);

    return { status: 200, jsonBody: withReadableSwatchUrl(fullResult.rows[0], request.url) };
  } catch (error: any) {
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    const placeAnswer = storagePlaceAnswer(error);
    if (placeAnswer) return placeAnswer;
    if (error instanceof ReviewSaveRefusedError) {
      return { status: 409, jsonBody: { error: error.message, code: "save_taken_back" } };
    }
    if (error instanceof RequestBodyError) {
      return { status: error.status, jsonBody: { error: error.message } };
    }
    return internalServerError(context, error, "Failed to update polish", "polishes.update");
  }
}

/** The polish as it is now for the caller; null when they cannot see it, as another user's private one. */
async function readPolish(request: HttpRequest, userId: number, shadeId: number): Promise<Polish | null> {
  const { rows } = await query<Polish>(`${POLISH_SELECT}\n   WHERE s.shade_id = $2 AND ${POLISH_VISIBLE_SQL}`, [userId, shadeId]);
  return rows[0] ? withReadableSwatchUrl(rows[0], request.url) : null;
}

/** 409 with the polish as it is: the write's `expected` no longer held. */
async function polishChangedAnswer(
  request: HttpRequest,
  userId: number,
  shadeId: number,
  error: PolishChangedError
): Promise<HttpResponseInit> {
  const polish = await readPolish(request, userId, shadeId);
  if (!polish) return { status: 404, jsonBody: { error: "Polish not found" } };
  const answer: PolishChangedResponse = { error: error.message, code: "polish_changed", polish };
  return { status: 409, jsonBody: answer };
}

/**
 * `DELETE /api/polishes/{id}`: takes the polish off the caller's list. What a row with the user's own
 * details on it needs, and `offWishlist` (the ♡ switched off, which deletes no such row):
 * `planRemoval`.
 */
async function deletePolish(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("DELETE /api/polishes");

  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "Polish id is required" } };
  }

  try {

    const shadeId = parseIdText(id);
    if (shadeId === null) {
      return { status: 400, jsonBody: { error: "Invalid polish id" } };
    }

    // Clients from before #1039 send no body.
    const sent: PolishDeleteRequest = request.headers.get("content-type")?.includes("json")
      ? await readJsonObject(request)
      : {};
    const { offWishlist = false, confirmed = false } = sent;
    if (typeof offWishlist !== "boolean" || typeof confirmed !== "boolean") {
      return { status: 400, jsonBody: { error: "offWishlist and confirmed must be true or false" } };
    }
    const expected = parseExpectation(sent.expected);

    // #270: the item and its private nail photo (image_asset rows) are deleted in one transaction;
    // the photo blobs are deleted only after it commits, so a failure leaves both untouched.
    const { deletedId, kept, nailPhotoBlobUrls } = await retryDeadlocks(() => transaction(async (client) => {
      // Lock the caller's row first: a concurrent nail-photo PUT locks it too, so it cannot attach
      // a new photo between the detach and the delete.
      await client.query(
        `SELECT inventory_item_id
         FROM user_inventory_item
         WHERE shade_id = $1 AND user_id = $2
         FOR UPDATE`,
        [shadeId, userId]
      );
      if (expected) await assertAsExpected(client, userId, shadeId, expected);
      const plan = await planRemoval(client, userId, shadeId, { offWishlist, confirmed });
      if (plan !== "delete") return { deletedId: null, kept: plan === "kept", nailPhotoBlobUrls: [] };
      const blobUrls = await detachNailPhotosForShade(client, userId, shadeId);
      // inventory_event rows are detached (ON DELETE SET NULL), not deleted: wear history is kept
      // by user + shade and re-attached if the polish is re-added (D8, #317).
      const result = await client.query<{ id: string }>(
        `DELETE FROM user_inventory_item
         WHERE shade_id = $1 AND user_id = $2
         RETURNING inventory_item_id::text AS id`,
        [shadeId, userId]
      );
      return { deletedId: result.rows[0]?.id ?? null, kept: false, nailPhotoBlobUrls: blobUrls };
    }));

    await deleteNailPhotoBlobs(nailPhotoBlobUrls, context);

    if (deletedId === null && !kept) {
      return { status: 404, jsonBody: { error: "Polish not found for user" } };
    }

    await invalidatePolishCachesForUser(userId, [shadeId]);

    const polish = offWishlist ? await readPolish(request, userId, shadeId) : null;
    const answer: PolishDeleteResponse = {
      message: kept ? "Polish taken off the wishlist" : "Polish deleted successfully",
      id: deletedId ?? String(polish?.inventoryItemId ?? ""),
      ...(polish ? { polish } : {}),
    };
    return { status: 200, jsonBody: answer };
  } catch (error: any) {
    if (error instanceof PolishChangedError) {
      return polishChangedAnswer(request, userId, Number(id), error);
    }
    if (error instanceof InventoryValidationError || error instanceof RequestBodyError) {
      const status = error instanceof RequestBodyError ? error.status : 400;
      return { status, jsonBody: { error: error.message } };
    }
    if (error instanceof PolishHasDetailsError) {
      const answer: PolishHasDetailsResponse = { error: error.message, code: "polish_has_details", details: error.details };
      return { status: 409, jsonBody: answer };
    }
    return internalServerError(context, error, "Failed to delete polish", "polishes.delete");
  }
}

async function recalcHex(request: HttpRequest, context: InvocationContext, _userId: number): Promise<HttpResponseInit> {
  context.log("POST /api/polishes/{id}/recalc-hex");

  const id = request.params.id;
  if (!id) {
    return { status: 400, jsonBody: { error: "Polish id is required" } };
  }

  const shadeId = parseIdText(id);
  if (shadeId === null) {
    return { status: 400, jsonBody: { error: "Invalid polish id" } };
  }

  try {
    const shadeResult = await query<{
      shade_id: number;
      shade_name_canonical: string;
      detected_hex: string | null;
      vendor_hex: string | null;
      hex_agreement: number | null;
      storage_url: string | null;
      vendor_tags: string[] | null;
      product_description_text: string | null;
      product_descriptors: string[] | null;
      product_category: string;
    }>(
      `SELECT s.shade_id,
              s.shade_name_canonical,
              s.product_category,
              s.detected_hex,
              s.vendor_hex,
              s.hex_agreement::float8 AS hex_agreement,
              ia.storage_url,
              CASE
                WHEN cardinality(s.finishes) > 0
                  THEN s.finishes
                WHEN s.finish IS NOT NULL AND btrim(s.finish) <> ''
                  THEN ARRAY[s.finish]::text[]
                ELSE NULL::text[]
              END AS vendor_tags,
              pt.description_text AS product_description_text,
              pt.descriptors AS product_descriptors
       FROM shade s
       LEFT JOIN swatch sw ON sw.shade_id = s.shade_id
       LEFT JOIN image_asset ia ON ia.image_id = sw.image_id_original
       -- Vendor product text (#352) of the most recently seen linked product: a finish hint for
       -- the vision prompt only, never part of the response.
       LEFT JOIN LATERAL (
         SELECT NULLIF(btrim(ep.normalized_json ->> 'descriptionText'), '') AS description_text,
                CASE WHEN jsonb_typeof(ep.normalized_json -> 'descriptors') = 'array'
                  THEN ARRAY(SELECT jsonb_array_elements_text(ep.normalized_json -> 'descriptors'))
                END AS descriptors
         FROM shade_source_product ssp
         JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
         JOIN data_source ds ON ds.data_source_id = ep.data_source_id
         WHERE ssp.shade_id = s.shade_id
         ORDER BY ${sourceKindRankSql("ds.metadata")},
                  ssp.last_seen_at DESC, ep.fetched_at DESC, ep.external_product_id DESC
         LIMIT 1
       ) pt ON true
       WHERE s.shade_id = $1
       ORDER BY COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id DESC
       LIMIT 1`,
      [shadeId]
    );

    if (shadeResult.rows.length === 0) {
      return { status: 404, jsonBody: { error: "Shade not found" } };
    }

    // Hex detection runs on color polishes only (#349, D-D): a topper, coat or treatment has no
    // meaningful single hex, and an accessory is not a polish.
    const productCategory = resolveProductCategory(shadeResult.rows[0].product_category);
    if (productCategory !== "color") {
      return {
        status: 409,
        jsonBody: {
          error: `Hex detection only runs on color polishes; this shade is a ${productCategory}`,
          code: "not_color_polish",
        },
      };
    }

    const shade = shadeResult.rows[0];

    if (!shade.storage_url) {
      return {
        status: 422,
        jsonBody: {
          error: "No image available for hex detection",
          shadeId: String(shade.shade_id),
          shadeName: shade.shade_name_canonical,
        },
      };
    }

    const blob = await readBlobFromStorageUrl(shade.storage_url);
    const dataUri = `data:${blob.contentType};base64,${blob.bytes.toString("base64")}`;

    const rawResult = await detectHexWithAzureOpenAI(dataUri, {
      onLog: (level, msg) => {
        if (level === "error") context.error(msg);
        else if (level === "warn") context.warn(msg);
        else context.log(msg);
      },
      vendorContext: {
        shadeName: shade.shade_name_canonical,
        vendorHex: shade.vendor_hex,
        tags: shade.vendor_tags,
        descriptionText: shade.product_description_text ?? null,
        descriptors: shade.product_descriptors ?? null,
      },
    });
    // HEX_DETECTION_SNAP_ENABLED: same post-processing as ingestion, on the bytes the model saw.
    const snapped = await snapDetectionToImage(rawResult, async () => blob.bytes, {
      source: sourceOfPhoto(shade.storage_url),
      label: `shade ${shade.shade_id}`,
      onLog: (level, msg, data) => {
        if (level === "warn") context.warn(msg, data ?? "");
        else context.log(msg, data ?? "");
      },
    });
    const result = snapped.detection;
    const snap = {
      snapped: snapped.skipped === null,
      modelHex: rawResult.hex,
      snapDistance: snapped.snap?.snapDistance ?? null,
    };
    const tokenUsage = result.usage || null;
    if (tokenUsage) {
      const tokenUsageLog = {
        shadeId: String(shade.shade_id),
        promptTokens: tokenUsage.promptTokens,
        completionTokens: tokenUsage.completionTokens,
        totalTokens: tokenUsage.totalTokens,
      };
      context.log("[recalc-hex] Azure OpenAI token usage", tokenUsageLog);
    }

    const previousHex = shade.detected_hex;
    const previousAgreement = shade.hex_agreement;
    const provenance = provenanceFromDetection(result);
    const finishCatalog = await loadFinishCatalog();
    const vendorFinishes =
      shade.vendor_tags
        ?.map((t) => canonicalizeFinish(t, finishCatalog) || normalizeFinish(t) || t.trim().toLowerCase())
        .filter((v): v is string => Boolean(v)) ?? [];
    const aiFinishes = result.finishes ?? [];
    const mergedFinishes = Array.from(new Set([...vendorFinishes, ...aiFinishes]));

    if (!result.hex) {
      return {
        status: 200,
        jsonBody: {
          message: "Could not detect hex from image",
          shadeId: String(shade.shade_id),
          shadeName: shade.shade_name_canonical,
          previousHex,
          detectedHex: null,
          confidence: result.confidence,
          method: provenance.method,
          model: provenance.model,
          promptVersion: provenance.promptVersion,
          finishes: mergedFinishes.length ? mergedFinishes : null,
          tokenUsage,
        },
      };
    }

    // Admin recalculation always overwrites, so provenance is rewritten unconditionally.
    // hex_agreement (vendor_hex ↔ detected_hex) is a generated column; read it back below.
    const updated = await query<{ hexAgreement: number | null }>(
      `UPDATE shade
         SET detected_hex = $2,
             detected_finishes = $3,
             detected_hex_confidence = $4,
             detected_hex_method = $5,
             detected_hex_model = $6,
             detected_hex_prompt_version = $7,
             detected_hex_at = now(),
             updated_at = now()
       WHERE shade_id = $1
       RETURNING hex_agreement::float8 AS "hexAgreement"`,
      [
        shadeId,
        result.hex,
        mergedFinishes.length ? mergedFinishes : null,
        provenance.confidence,
        provenance.method,
        provenance.model,
        provenance.promptVersion,
      ]
    );
    const hexAgreement = updated.rows[0]?.hexAgreement ?? null;

    await Promise.all([
      invalidateGlobalPolishCaches(),
      invalidateCatalogCaches([shadeId]),
    ]);

    return {
      status: 200,
      jsonBody: {
        message: previousHex
          ? `Updated detected hex from ${previousHex} to ${result.hex}`
          : `Detected hex ${result.hex}`,
        shadeId: String(shade.shade_id),
        shadeName: shade.shade_name_canonical,
        previousHex,
        detectedHex: result.hex,
        confidence: result.confidence,
        method: provenance.method,
        model: provenance.model,
        promptVersion: provenance.promptVersion,
        vendorHex: shade.vendor_hex,
        previousHexAgreement: previousAgreement,
        hexAgreement,
        finishes: mergedFinishes.length ? mergedFinishes : null,
        snap,
        tokenUsage,
      },
    };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to recalculate hex", "polishes.recalc-hex");
  }
}

/**
 * Upper bound on the raw JSON body. The decoded image is capped at 5 MB by
 * validateImageUpload; base64 inflates that by 4/3, plus a little slack for the
 * data-URL prefix and option fields.
 */
const MATCH_IMAGE_MAX_BODY_BYTES = Math.ceil((5 * 1024 * 1024 * 4) / 3) + 16 * 1024;

/**
 * POST /api/polishes/match-image — extract the dominant colors of an uploaded
 * photo and rank the caller's shades by OKLAB distance to them: the owned
 * collection by default, or the wishlist / whole visible catalog (`scope`),
 * optionally narrowed by `finishes` and `families` (#105).
 *
 * Privacy: the image is decoded in memory only. It is never written to blob
 * storage, the database, the cache, or logs.
 */
async function matchImage(
  request: HttpRequest,
  context: InvocationContext,
  userId: number
): Promise<HttpResponseInit> {
  context.log("POST /api/polishes/match-image");

  let body: unknown;
  try {
    body = JSON.parse((await readBytesCapped(request, MATCH_IMAGE_MAX_BODY_BYTES)).toString("utf8"));
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return { status: 413, jsonBody: { error: "Image too large (max 5MB)" } };
    }
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }

  let extractedColors: PolishImageMatchResponse["extractedColors"];
  let parsed: ParsedMatchImageRequest;
  try {
    parsed = parseMatchImageRequest(body);
    extractedColors = await extractImagePalette(parsed.bytes, parsed.maxColors, parsed);
  } catch (error) {
    if (error instanceof MatchImageInputError) {
      return { status: 400, jsonBody: { error: error.message } };
    }
    context.error("Error extracting image colors:", error);
    trackException(error, { route: "polishes-match-image", stage: "extract" });
    return { status: 500, jsonBody: { error: "Failed to process image" } };
  }

  const { scope } = parsed;
  if (extractedColors.length === 0) {
    const emptyBody: PolishImageMatchResponse = {
      extractedColors: [],
      matches: [],
      colorMatches: [],
      candidateCount: 0,
      scope,
    };
    return { status: 200, jsonBody: emptyBody };
  }

  try {
    let canonicalFinishes: string[] = [];
    let legacyFinishes: string[] = [];
    if (parsed.finishes.length > 0) {
      canonicalFinishes = canonicalizeFinishes(parsed.finishes, await loadFinishCatalog());
      legacyFinishes = Array.from(
        new Set([
          ...parsed.finishes,
          ...canonicalFinishes,
          ...(canonicalFinishes.includes("creme") ? ["cream"] : []),
        ])
      );
    }

    // Stage 1: score lightweight rows (ids + hexes) so the whole catalog stays cheap to rank.
    // The inventory LEFT JOIN is scoped to the caller ($1), so the owned/wishlist scopes only
    // ever see the caller's own rows, and POLISH_VISIBLE_SQL hides other users' private shades.
    const candidateWhere = buildMatchCandidateWhere(
      { scope, canonicalFinishes, legacyFinishes, families: parsed.families },
      POLISH_VISIBLE_SQL
    );
    const candidates = await query<Polish>(
      `SELECT s.shade_id::text                       AS id,
              COALESCE(b.name_canonical, '')         AS brand,
              COALESCE(s.shade_name_canonical, '')   AS name,
              s.vendor_hex                           AS "vendorHex",
              s.detected_hex                         AS "detectedHex",
              s.name_hex                             AS "nameHex"
       FROM shade s
       JOIN brand b ON s.brand_id = b.brand_id
       LEFT JOIN user_inventory_item ui
         ON ui.shade_id = s.shade_id
        AND ui.user_id = $1
       WHERE ${candidateWhere.where}`,
      [userId, ...candidateWhere.params]
    );

    const { matches: flatMatches, candidateCount } = rankPolishMatches(candidates.rows, extractedColors, parsed.limit);
    const groups = rankColorMatches(candidates.rows, extractedColors, parsed.perColorLimit);

    // Stage 2: full polish rows (caller's inventory fields, swatch image) for the winners only.
    const winnerIds = Array.from(
      new Set([...flatMatches, ...groups.flatMap((group) => group.matches)].map((match) => match.polish.id))
    );
    const fullById = new Map<string, Polish>();
    if (winnerIds.length > 0) {
      const full = await query<Polish>(
        `${POLISH_SELECT}
         WHERE s.shade_id = ANY($2::bigint[])
           AND ${POLISH_VISIBLE_SQL}`,
        [userId, winnerIds]
      );
      for (const polish of mapReadableSwatchUrls(full.rows, request.url)) {
        fullById.set(polish.id, polish);
      }
    }
    const hydrate = (list: PolishImageMatchResponse["matches"]) =>
      list.flatMap((match) => {
        const polish = fullById.get(match.polish.id);
        return polish ? [{ ...match, polish }] : [];
      });

    const matches = hydrate(flatMatches);
    const colorMatches = groups.map((group) => ({ hex: group.hex, matches: hydrate(group.matches) }));

    trackEvent("polish.match_image", {
      userId,
      scope,
      finishFilterCount: parsed.finishes.length,
      familyFilterCount: parsed.families.length,
      excludeSkinTones: parsed.excludeSkinTones,
      excludeBackground: parsed.excludeBackground,
      preferVibrant: parsed.preferVibrant,
      extractedColorCount: extractedColors.length,
      candidateCount,
      matchCount: matches.length,
      highConfidenceCount: matches.filter((m) => m.confidence === "high").length,
    });

    const responseBody: PolishImageMatchResponse = {
      extractedColors,
      matches,
      colorMatches,
      candidateCount,
      scope,
    };
    return { status: 200, jsonBody: responseBody };
  } catch (error: any) {
    context.error("Error matching polishes to image:", error);
    trackException(error, { route: "polishes-match-image", stage: "match" });
    return { status: 500, jsonBody: { error: "Failed to match polishes" } };
  }
}

/**
 * ORDER BY clauses for the admin hex-review queue. `agreement` puts the largest
 * vendor↔detected OKLAB distance first (shades without both hexes last); `confidence`
 * puts the lowest detector confidence first (unrecorded confidence last).
 */
const HEX_REVIEW_ORDER: Record<HexReviewSort, string> = {
  agreement: "s.hex_agreement DESC NULLS LAST, s.detected_hex_confidence ASC NULLS LAST, s.shade_id",
  confidence: "s.detected_hex_confidence ASC NULLS LAST, s.hex_agreement DESC NULLS LAST, s.shade_id",
};

/**
 * GET /api/polishes-admin/hex-review (admin-only)
 *
 * Lists shades that have a detected hex, ordered by worst vendor↔detected agreement
 * (`sort=agreement`, default) or lowest detection confidence (`sort=confidence`), so
 * weak detections can be reviewed and re-run with recalc-hex.
 *
 * Query: `sort`, `page` (default 1), `pageSize` (default 50, max 200),
 * `flaggedOnly=true` (only agreement > MEDIUM), `method`, `promptVersion`, `brand`.
 */
async function getHexReview(request: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  context.log("GET /api/polishes-admin/hex-review");
  try {
    const url = new URL(request.url);
    const sortParam = url.searchParams.get("sort")?.trim().toLowerCase() || "agreement";
    if (sortParam !== "agreement" && sortParam !== "confidence") {
      return { status: 400, jsonBody: { error: "sort must be 'agreement' or 'confidence'" } };
    }
    const sort: HexReviewSort = sortParam;
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const pageSize = Math.min(200, Math.max(1, parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
    const offset = (page - 1) * pageSize;

    // Color polishes only: recalc-hex refuses other categories (#349), so they cannot be fixed here.
    const conditions: string[] = ["s.detected_hex IS NOT NULL", "s.product_category = 'color'"];
    const params: Array<string | number> = [];
    const addParam = (value: string | number) => {
      params.push(value);
      return `$${params.length}`;
    };

    if (url.searchParams.get("flaggedOnly") === "true") {
      conditions.push(`s.hex_agreement > ${addParam(MEDIUM_CONFIDENCE_MAX_DISTANCE)}`);
    }
    const method = url.searchParams.get("method")?.trim();
    if (method) conditions.push(`s.detected_hex_method = ${addParam(method)}`);
    const promptVersion = url.searchParams.get("promptVersion")?.trim();
    if (promptVersion) conditions.push(`s.detected_hex_prompt_version = ${addParam(promptVersion)}`);
    const brand = url.searchParams.get("brand")?.trim();
    if (brand) conditions.push(`b.name_canonical ILIKE ${addParam(`%${brand}%`)}`);

    const where = conditions.join(" AND ");

    const countResult = await query<{ total: string }>(
      `SELECT count(*)::text AS total
       FROM shade s
       JOIN brand b ON b.brand_id = s.brand_id
       WHERE ${where}`,
      params
    );

    const rowsResult = await query<Omit<HexReviewItem, "displayHex" | "displaySource" | "flagged">>(
      `SELECT
         s.shade_id::text                      AS "shadeId",
         COALESCE(b.name_canonical, '')        AS brand,
         COALESCE(s.shade_name_canonical, '')  AS name,
         s.status,
         s.vendor_hex                          AS "vendorHex",
         s.detected_hex                        AS "detectedHex",
         s.name_hex                            AS "nameHex",
         s.detected_hex_confidence::float8     AS "detectedHexConfidence",
         s.detected_hex_method                 AS "detectedHexMethod",
         s.detected_hex_model                  AS "detectedHexModel",
         s.detected_hex_prompt_version         AS "detectedHexPromptVersion",
         s.detected_hex_at                     AS "detectedHexAt",
         s.hex_agreement::float8               AS "hexAgreement"
       FROM shade s
       JOIN brand b ON b.brand_id = s.brand_id
       WHERE ${where}
       ORDER BY ${HEX_REVIEW_ORDER[sort]}
       LIMIT ${addParam(pageSize)} OFFSET ${addParam(offset)}`,
      params
    );

    const items: HexReviewItem[] = rowsResult.rows.map((row) => {
      const resolution = resolveDisplayHexDetailed({
        vendorHex: row.vendorHex ?? undefined,
        detectedHex: row.detectedHex ?? undefined,
        nameHex: row.nameHex ?? undefined,
        hexAgreement: row.hexAgreement,
      });
      return {
        ...row,
        displayHex: resolution.hex ?? null,
        displaySource: resolution.source,
        flagged: resolution.flagged,
      };
    });

    const body: HexReviewResponse = {
      items,
      total: parseInt(countResult.rows[0]?.total ?? "0", 10),
      page,
      pageSize,
      sort,
      disagreementThreshold: MEDIUM_CONFIDENCE_MAX_DISTANCE,
    };
    return { status: 200, jsonBody: body };
  } catch (error: any) {
    return internalServerError(context, error, "Failed to list hex review queue", "polishes.hex-review");
  }
}

app.http("polishes-list", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/{id?}",
  handler: withCors(withGzipJson(withAuth(getPolishes))),
});

app.http("polishes-held", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes-held",
  handler: withCors(withAuth(getHeldPolish)),
});

app.http("polishes-create", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes",
  handler: withCors(withAuth(createPolish)),
});

app.http("polishes-mutate", {
  methods: ["PUT", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/{id}",
  handler: withCors(
    withAuth(async (request, context, userId) => {
      if (request.method?.toUpperCase() === "PUT") {
        return updatePolish(request, context, userId);
      }
      if (request.method?.toUpperCase() === "DELETE") {
        return deletePolish(request, context, userId);
      }
      return { status: 405, jsonBody: { error: "Method not allowed" } };
    })
  ),
});

app.http("polishes-recalc-hex", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/{id}/recalc-hex",
  handler: withCors(withAdmin(recalcHex)),
});

app.http("polishes-admin-hex-review", {
  methods: ["GET", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes-admin/hex-review",
  handler: withCors(withAdmin(async (request, context) => getHexReview(request, context))),
});

app.http("polishes-match-image", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "polishes/match-image",
  handler: withCors(withAuth(matchImage)),
});
