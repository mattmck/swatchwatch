/**
 * Repair for retailer shades named after a collection instead of a polish (#552).
 *
 * The retailer title parser used to read Beyond Polish's "OPI Nail Lacquer - Big Apple Energy
 * 0.5 oz - #NLS072 - OPIcons Spring 2026" as the shade "OPIcons Spring 2026", so every polish of
 * the collection landed on one or two shades with that name. The parser is fixed
 * (`parseRetailerTitle`), but a listing keeps its shade on the next ingest, so this job moves them.
 *
 * Rules (one shade at a time; `planCollectionSplit` is the pure part):
 * - A candidate is an `active`, unmerged shade with no product line and a listing whose title ends
 *   in the shade's own name after a `#CODE`.
 * - Every listing of the shade must be a retailer's or feed's and must name another polish when its
 *   title is parsed again; otherwise the whole shade is skipped and listed.
 * - One name can be two products (OPI's lacquer `NLS066` and Infinite Shine `ISLS066`): listings
 *   whose vendor codes or product lines differ get a shade each, as ingestion and the
 *   name-duplicates job keep them apart (#911). A listing without a code joins the one shade it
 *   fits, whatever order the listings were stored in; when it fits several the whole shade is
 *   skipped.
 * - Each polish gets a new shade (`catalog_authority = 'retailer'`, no finish) with its listings,
 *   its code and title as aliases, and the barcodes that came from those listings. The old shade is
 *   set to `excluded`, never deleted; its picture and color belong to one unknown polish of the
 *   collection and stay with it. The next refresh of the store gives each new shade its own, and
 *   the "Empty shade finishes" backfill its finishes.
 * - Anything a person did keeps the shade as it is: a row that refers to it from any table that is
 *   not its own catalog data (inventory, mani log, wear events, eval samples, learned barcodes …),
 *   a user's photo, an admin edit, a user-created or approved shade.
 * - The job never merges. A new shade that shares its name key with another shade of the brand is
 *   reported in `sameNameShadeIds`; the name-duplicates job merges those under its own rules.
 * - Every split writes an `admin_audit_event` (`shade.catalog_correct`) in the same transaction.
 * A dry run (the default) runs the same statements and rolls them back, so its report is exact but
 * for the ids of shades it would create. Keyset-paginated over `shade_id`; idempotent.
 */
import { normalizeMatchText, shadeNameKey } from "swatchwatch-shared";
import { isGenericRetailerName, isVendorCodeSegment, parseRetailerTitle } from "./connectors/retailer-title";
import { stripRetailerExclusiveSuffix } from "./connectors/shopify-title";
import { loadDeleteBlockers } from "./makeupapi-dedupe";
import { recordVendorCodeKey } from "./same-name-candidates";
import { isBrandSourceSql } from "./source-settings";

const DEFAULT_BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 200;
const AUDIT_NOTE = "Collection-name repair (#552)";

/** Catalog rows of the shade itself: moved, or left with the excluded shade. Any other table's row keeps it. */
const OWN_CATALOG_TABLES = new Set(["shade_alias", "shade_source_product", "shade_category_change", "swatch", "sku"]);

export interface CollectionNamedListing {
  externalProductId: number;
  dataSource: string;
  listingTitle: string | null;
  brand: string | null;
  rawVendor: string | null;
  brandSource: boolean;
}

export interface CollectionNamedShadeRow {
  shadeId: number;
  brandId: number;
  brand: string;
  name: string;
  productCategory: string;
  listings: CollectionNamedListing[];
}

export interface PlannedSplitShade {
  name: string;
  externalProductIds: number[];
  /** The vendor code its listings carry (more than one only as spellings of the same code). */
  vendorCodes: string[];
  /** Vendor codes and listing titles, as ingestion records them for a retailer's shade. */
  aliases: string[];
}

export type CollectionSplitSkipReason = "brand_store_listing" | "title_not_parsed" | "name_still_read" | "listing_fits_several";

export type CollectionSplitPlan =
  | { action: "split"; shades: PlannedSplitShade[] }
  | { action: "skip"; reason: CollectionSplitSkipReason };

/** Which polishes a collection-named shade holds. Pure. */
export function planCollectionSplit(row: CollectionNamedShadeRow): CollectionSplitPlan {
  if (row.listings.some((listing) => listing.brandSource)) return { action: "skip", reason: "brand_store_listing" };
  if (row.listings.length === 0) return { action: "skip", reason: "title_not_parsed" };
  const read: ReadListing[] = [];
  for (const listing of [...row.listings].sort((a, b) => a.externalProductId - b.externalProductId)) {
    const listingTitle = listing.listingTitle?.trim() ?? "";
    const prefixes = [row.brand, listing.rawVendor].filter(
      (value): value is string => typeof value === "string" && value.trim() !== ""
    );
    const parsed = listingTitle ? parseRetailerTitle(listingTitle, listing.brand?.trim() || row.brand, prefixes) : null;
    const name = parsed && !parsed.isSet ? stripRetailerExclusiveSuffix(parsed.shadeName).trim() : "";
    const key = shadeNameKey(name);
    if (key === "" || isVendorCodeSegment(name) || [listing.brand, ...prefixes].some((brand) => isGenericRetailerName(name, brand))) {
      return { action: "skip", reason: "title_not_parsed" };
    }
    if (key === shadeNameKey(row.name)) return { action: "skip", reason: "name_still_read" };
    read.push({
      externalProductId: listing.externalProductId,
      listingTitle,
      name,
      key,
      vendorCode: parsed?.vendorCode?.trim() ?? "",
      codeKey: recordVendorCodeKey(parsed?.vendorCode),
      lineKey: normalizeMatchText(parsed?.productLine ?? ""),
    });
  }

  const products = groupByProduct(read);
  if (products === null) return { action: "skip", reason: "listing_fits_several" };

  const distinct = (values: string[]) => [...new Set(values.filter((value) => value !== ""))];
  const shades = products
    .map((product) => [...product].sort((a, b) => a.externalProductId - b.externalProductId))
    .sort((a, b) => a[0].externalProductId - b[0].externalProductId)
    .map((product) => ({
      name: product[0].name,
      externalProductIds: product.map((listing) => listing.externalProductId),
      vendorCodes: distinct(product.map((listing) => listing.vendorCode)),
      aliases: distinct(product.flatMap((listing) => [listing.vendorCode, listing.listingTitle])),
    }));
  return { action: "split", shades };
}

/**
 * The listings of each product, or null when one could belong to several. Listings are placed from
 * the most to the least telling title (code, product line, name only), and each step looks only at
 * what the steps before it settled, so the order the listings were stored in never decides.
 */
function groupByProduct(read: ReadListing[]): ReadListing[][] | null {
  const products: Array<{ key: string; codeKey: string | null; lines: Set<string>; listings: ReadListing[] }> = [];
  const add = (listing: ReadListing) =>
    products.push({
      key: listing.key,
      codeKey: listing.codeKey,
      lines: new Set(listing.lineKey ? [listing.lineKey] : []),
      listings: [listing],
    });

  for (const listing of read.filter((one) => one.codeKey !== null)) {
    const product = products.find((one) => one.key === listing.key && one.codeKey === listing.codeKey);
    if (!product) {
      add(listing);
      continue;
    }
    product.listings.push(listing);
    if (listing.lineKey) product.lines.add(listing.lineKey);
  }

  for (const listing of read.filter((one) => one.codeKey === null && one.lineKey !== "")) {
    const fits = products.filter(
      (product) => product.key === listing.key && [...product.lines].every((line) => line === listing.lineKey)
    );
    if (fits.length > 1) return null;
    if (fits.length === 0) {
      add(listing);
      continue;
    }
    // Two lines that both fit a product whose coded titles name none: either could be that product.
    if (fits[0].listings.some((other) => other.lineKey !== "" && other.lineKey !== listing.lineKey)) return null;
    fits[0].listings.push(listing);
  }

  for (const listing of read.filter((one) => one.codeKey === null && one.lineKey === "")) {
    const fits = products.filter((product) => product.key === listing.key);
    if (fits.length > 1) return null;
    if (fits.length === 1) fits[0].listings.push(listing);
    else add(listing);
  }
  return products.map((product) => product.listings);
}

/** One listing's title as today's parser reads it. */
interface ReadListing {
  externalProductId: number;
  listingTitle: string;
  name: string;
  key: string;
  vendorCode: string;
  /** Null when the title has no code. */
  codeKey: string | null;
  /** Empty when the title names no product line. */
  lineKey: string;
}

export interface CollectionNameOptions {
  afterShadeId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
}

export interface CollectionNameSplit {
  shadeId: number;
  brand: string;
  name: string;
  shades: Array<{
    /** The new shade; in a dry run the id it would have had, rolled back. */
    shadeId: number;
    name: string;
    vendorCodes: string[];
    externalProductIds: number[];
    /** Other active or excluded shades of the brand with this name key, from before this split (the name-duplicates job's work). */
    sameNameShadeIds: number[];
  }>;
}

export interface CollectionNameReport {
  dryRun: boolean;
  /** Collection-named shades read in this batch. */
  scanned: number;
  split: number;
  shadesCreated: number;
  listingsMoved: number;
  barcodesMoved: number;
  splits: CollectionNameSplit[];
  /** `reasons`: a `CollectionSplitSkipReason`, or what still uses the shade (a table name, "admin edit" …). */
  skipped: Array<{ shadeId: number; brand: string; name: string; reasons: string[] }>;
  /** Pass as `afterShadeId` for the next batch; null when the scan is finished. */
  nextAfterShadeId: number | null;
}

interface QueryClient {
  query<R extends Record<string, any> = any>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface CollectionNameDb {
  query: QueryClient["query"];
  transaction<T>(callback: (client: QueryClient) => Promise<T>): Promise<T>;
}

export function parseCollectionNameBody(raw: unknown): Omit<CollectionNameOptions, "adminUserId"> | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const afterShadeId = body.afterShadeId ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterShadeId !== "number" || !Number.isSafeInteger(afterShadeId) || afterShadeId < 0) {
    return "afterShadeId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") return "dryRun must be a boolean";
  return { afterShadeId, limit, dryRun };
}

class DryRunRollback extends Error {
  constructor() {
    super("Collection-name repair dry run (rolled back)");
  }
}

/** The title's last " - " segment is the shade's name, and a `#CODE` stands before it. */
const COLLECTION_NAMED_SQL = String.raw`EXISTS (
         SELECT 1
         FROM shade_source_product ssp
         JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
         WHERE ssp.shade_id = s.shade_id
           AND ep.normalized_json ->> 'listingTitle' ~ '#.*\s[-–—]\s'
           AND shade_name_key(regexp_replace(ep.normalized_json ->> 'listingTitle', '^.*\s[-–—]\s+', '')) = s.name_key
       )`;

export async function runCollectionNameBatch(
  db: CollectionNameDb,
  options: CollectionNameOptions
): Promise<CollectionNameReport & { changedShadeIds: number[] }> {
  const report: CollectionNameReport = {
    dryRun: options.dryRun,
    scanned: 0,
    split: 0,
    shadesCreated: 0,
    listingsMoved: 0,
    barcodesMoved: 0,
    splits: [],
    skipped: [],
    nextAfterShadeId: null,
  };

  const apply = async (client: QueryClient): Promise<number[]> => {
    // Locked before the listings are read: an ingest that adds one waits for the commit.
    const locked = await client.query<{ shadeId: string }>(
      `SELECT s.shade_id::text AS "shadeId"
       FROM shade s
       WHERE s.shade_id > $1
         AND s.merged_into_shade_id IS NULL
         AND s.status = 'active'
         AND s.product_line_id IS NULL
         AND s.name_key <> ''
         AND ${COLLECTION_NAMED_SQL}
       ORDER BY s.shade_id
       LIMIT $2
       FOR UPDATE OF s`,
      [options.afterShadeId, options.limit]
    );
    const shadeIds = locked.rows.map((row) => Number(row.shadeId));
    report.scanned = shadeIds.length;
    report.nextAfterShadeId = shadeIds.length === options.limit ? shadeIds[shadeIds.length - 1] : null;
    if (shadeIds.length === 0) return [];

    const candidates = await client.query(
      `SELECT s.shade_id::text AS "shadeId",
              s.brand_id::text AS "brandId",
              b.name_canonical AS brand,
              s.shade_name_canonical AS name,
              s.product_category AS "productCategory",
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                         'externalProductId', ep.external_product_id,
                         'dataSource', ds.name,
                         'listingTitle', ep.normalized_json ->> 'listingTitle',
                         'brand', ep.normalized_json ->> 'brand',
                         'rawVendor', ep.raw_json ->> 'vendor',
                         'brandSource', (${isBrandSourceSql("ds.metadata")})
                       ) ORDER BY ep.external_product_id)
                FROM shade_source_product ssp
                JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
                JOIN data_source ds ON ds.data_source_id = ep.data_source_id
                WHERE ssp.shade_id = s.shade_id
              ), '[]'::jsonb) AS listings,
              EXISTS (
                SELECT 1 FROM swatch sw
                JOIN image_asset ia ON ia.image_id = sw.image_id_original
                WHERE sw.shade_id = s.shade_id AND ia.owner_type <> 'source'
              ) AS "userPhoto"
       FROM shade s
       JOIN brand b ON b.brand_id = s.brand_id
       WHERE s.shade_id = ANY($1::bigint[])
       ORDER BY s.shade_id`,
      [shadeIds]
    );
    const blockers = await loadDeleteBlockers(client, shadeIds, OWN_CATALOG_TABLES);
    const changed: number[] = [];

    for (const raw of candidates.rows) {
      const row: CollectionNamedShadeRow = {
        shadeId: Number(raw.shadeId),
        brandId: Number(raw.brandId),
        brand: raw.brand,
        name: raw.name,
        productCategory: raw.productCategory,
        listings: (raw.listings as CollectionNamedListing[]).map((listing) => ({
          ...listing,
          externalProductId: Number(listing.externalProductId),
          brandSource: listing.brandSource === true,
        })),
      };
      const skip = (reasons: string[]) =>
        report.skipped.push({ shadeId: row.shadeId, brand: row.brand, name: row.name, reasons });
      const plan = planCollectionSplit(row);
      if (plan.action === "skip") {
        skip([plan.reason]);
        continue;
      }
      const inUse = [...(blockers.get(row.shadeId) ?? []), ...(raw.userPhoto === true ? ["user photo"] : [])];
      if (inUse.length > 0) {
        skip(inUse);
        continue;
      }

      const split: CollectionNameSplit = { shadeId: row.shadeId, brand: row.brand, name: row.name, shades: [] };
      for (const shade of plan.shades) {
        const sameName = await client.query<{ shadeId: string }>(
          `SELECT shade_id::text AS "shadeId"
           FROM shade
           WHERE brand_id = $1
             AND product_line_id IS NULL
             AND merged_into_shade_id IS NULL
             AND status IN ('active', 'excluded')
             AND name_key = shade_name_key($2::text)
             AND shade_id <> ALL($3::bigint[])
           ORDER BY shade_id`,
          [row.brandId, shade.name, split.shades.map((sibling) => sibling.shadeId)]
        );
        const created = await client.query<{ shadeId: string }>(
          `INSERT INTO shade (brand_id, shade_name_canonical, status, product_category, catalog_authority)
           VALUES ($1, $2, 'active', $3, 'retailer')
           RETURNING shade_id::text AS "shadeId"`,
          [row.brandId, shade.name, row.productCategory]
        );
        const shadeId = Number(created.rows[0].shadeId);
        const moved = await client.query(
          `UPDATE shade_source_product
           SET shade_id = $1
           WHERE shade_id = $2 AND external_product_id = ANY($3::bigint[])`,
          [shadeId, row.shadeId, shade.externalProductIds]
        );
        for (const alias of shade.aliases) {
          await client.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [shadeId, alias]);
        }
        report.barcodesMoved += await moveBarcodes(client, row.shadeId, shadeId, shade.externalProductIds);
        report.shadesCreated += 1;
        report.listingsMoved += moved.rowCount ?? 0;
        split.shades.push({
          shadeId,
          name: shade.name,
          vendorCodes: shade.vendorCodes,
          externalProductIds: shade.externalProductIds,
          sameNameShadeIds: sameName.rows.map((same) => Number(same.shadeId)),
        });
      }
      await client.query(`UPDATE shade SET status = 'excluded', updated_at = now() WHERE shade_id = $1`, [row.shadeId]);
      await client.query(
        `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
         VALUES ($1, NULL, 'shade.catalog_correct', $2::jsonb, $3)`,
        [
          options.adminUserId,
          JSON.stringify({
            shadeId: row.shadeId,
            brand: { id: row.brandId, name: row.brand },
            name: row.name,
            status: { from: "active", to: "excluded" },
            splitInto: split.shades,
          }),
          AUDIT_NOTE,
        ]
      );
      report.split += 1;
      report.splits.push(split);
      changed.push(row.shadeId, ...split.shades.map((shade) => shade.shadeId));
    }
    return changed;
  };

  if (!options.dryRun) {
    const changedShadeIds = await db.transaction(apply);
    return { ...report, changedShadeIds };
  }
  try {
    await db.transaction(async (client) => {
      await apply(client);
      throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return { ...report, changedShadeIds: [] };
}

/** Moves the barcodes that came from these products to a SKU of the new shade. */
async function moveBarcodes(
  client: QueryClient,
  fromShadeId: number,
  toShadeId: number,
  externalProductIds: number[]
): Promise<number> {
  const barcodes = await client.query<{ barcodeId: string }>(
    `SELECT b.barcode_id::text AS "barcodeId"
     FROM barcode b
     JOIN sku k ON k.sku_id = b.sku_id
     WHERE k.shade_id = $1 AND b.external_product_id = ANY($2::bigint[])`,
    [fromShadeId, externalProductIds]
  );
  if (barcodes.rows.length === 0) return 0;
  const sku = await client.query<{ skuId: string }>(
    `INSERT INTO sku (brand_id, product_line_id, shade_id, product_name)
     SELECT brand_id, product_line_id, shade_id, shade_name_canonical FROM shade WHERE shade_id = $1
     RETURNING sku_id::text AS "skuId"`,
    [toShadeId]
  );
  const moved = await client.query(`UPDATE barcode SET sku_id = $1 WHERE barcode_id = ANY($2::bigint[])`, [
    sku.rows[0].skuId,
    barcodes.rows.map((row) => row.barcodeId),
  ]);
  return moved.rowCount ?? 0;
}
