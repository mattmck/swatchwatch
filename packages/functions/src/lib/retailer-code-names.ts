/**
 * Repair for retailer shades stored under a vendor code instead of their name (#552).
 *
 * The retailer title parser used to read Beyond Polish's
 * "Zoya - Merritt 5 Oz. - #Zp1300 .5 oz. - #MERRITT" as the shade "#Zp1300" (vendor code
 * "MERRITT"), so the catalog gained a second Zoya shade per polish, named after its code. The
 * parser is fixed (`parseRetailerTitle`); this job renames the shades it already made.
 *
 * Rules (one shade at a time; `planCodeNameRepair` is the pure part):
 * - A candidate is an `active` or `excluded`, unmerged shade with no product line whose name is a
 *   bare `#CODE` (`isVendorCodeSegment`).
 * - It is left alone when a user created it or an admin approved it from the review queue (its
 *   name is theirs), and when a brand store lists it (the brand's own name wins; the brand-store
 *   correction owns those).
 * - Every stored listing that kept its title (`normalized_json.listingTitle`, retailer-mode
 *   Shopify records) is parsed again with today's parser. The shade is renamed when at least one
 *   title parses to a name that is not a code and every parsed title agrees on it (same
 *   `shadeNameKey`); otherwise it is skipped and listed with the reason.
 * - A parsed name that is only product-line, collection or size words, or the brand
 *   (`isGenericRetailerName`: "Nail Lacquer", "Fall 2024", "Mini"), is not a shade name: such a
 *   title is ignored, and a shade with no other name is skipped as `generic_name`.
 * - Code-named shades of one brand whose titles parse to the same name key are all skipped as
 *   `name_shared_by_code_shades` (every code-named shade of the brand is read, not only the
 *   batch's): different codes are different polishes, so the name they share is not a shade name
 *   and renaming them would hand them to the name-duplicates job. The same reason skips a shade
 *   whose new name is already held by a shade of the brand with another vendor code among its
 *   aliases (the brand's own shade, or one this job renamed earlier: it keeps its code as an
 *   alias), unless the code is a SKU of that shade's own brand-store listing.
 * - A rename changes `shade_name_canonical` only (the `name_key` column follows). The old code
 *   name and the code the title now parses to are kept as aliases, so vendor-code matching still
 *   finds the shade. Finishes, hexes, category, listings and inventory are never touched.
 * - Skip reasons: `user_or_approved_shade`, `brand_store_listing`, `no_listing_title`,
 *   `title_not_parsed`, `titles_disagree`, `generic_name`, `name_shared_by_code_shades`.
 * - The job never merges. A renamed shade that now shares its name key with another shade of the
 *   brand is reported in `sameNameShadeIds`; the name-duplicates job
 *   (`lib/name-duplicates.ts`) merges those under its own rules, so run it afterwards.
 * - Every rename writes an `admin_audit_event` (`shade.catalog_correct`) in the same transaction.
 * A dry run (the default) runs the same statements and rolls them back, so its report is exact.
 * Keyset-paginated over `shade_id`; idempotent (a renamed shade is no longer a candidate).
 */
import { shadeNameKey } from "swatchwatch-shared";
import { isGenericRetailerName, isVendorCodeSegment, parseRetailerTitle } from "./connectors/retailer-title";
import { stripRetailerExclusiveSuffix } from "./connectors/shopify-title";
import { recordVendorCodeKey, storeSkuKeys, storeSkusSql, vendorCodeKeys, vendorCodesDiffer } from "./same-name-candidates";
import { isBrandSourceSql } from "./source-settings";

const DEFAULT_BATCH_SIZE = 200;
const MAX_BATCH_SIZE = 1000;
const AUDIT_NOTE = "Retailer code-name repair (#552)";

/** A whole name that is a `#CODE` (Postgres regex; `isVendorCodeSegment` re-checks each row). */
export const CODE_NAME_SQL_PATTERN = String.raw`^\s*#\s*[A-Za-z0-9][A-Za-z0-9.-]*\s*$`;

export interface CodeNamedListing {
  externalProductId: number;
  dataSource: string;
  /** The listing's raw title when the connector kept it (retailer and feed records). */
  listingTitle: string | null;
  /** The brand the record was filed under (`normalized_json.brand`). */
  brand: string | null;
  /** The store's raw vendor (`raw_json.vendor`), which a title may start with instead. */
  rawVendor: string | null;
  /** The listing's data source is a brand store. */
  brandSource: boolean;
}

export interface CodeNamedShadeRow {
  shadeId: number;
  brandId: number;
  brand: string;
  name: string;
  /** Created by a user or approved from the review queue. */
  userShade: boolean;
  /** Distinct users with an inventory row for the shade. */
  holders: number;
  listings: CodeNamedListing[];
}

export type CodeNameSkipReason =
  | "user_or_approved_shade"
  | "brand_store_listing"
  | "no_listing_title"
  | "title_not_parsed"
  | "titles_disagree"
  | "generic_name"
  | "name_shared_by_code_shades"
  /** Renamed, merged or listed otherwise between the scan and the write; a re-run decides. */
  | "changed_during_run";

export type CodeNameRepairPlan =
  | {
      action: "rename";
      toName: string;
      /** The vendor code the title parses to now, when it has one. */
      vendorCode: string | null;
      listingTitle: string;
      externalProductId: number;
    }
  | { action: "skip"; reason: CodeNameSkipReason; titles: string[] };

/** The stored listing titles of a shade, trimmed, without the empty ones. */
function listingTitles(row: CodeNamedShadeRow): string[] {
  return row.listings.map((listing) => listing.listingTitle?.trim() ?? "").filter((title) => title !== "");
}

/** What to do with one code-named shade. Pure. */
export function planCodeNameRepair(row: CodeNamedShadeRow): CodeNameRepairPlan {
  const titles = listingTitles(row);
  const skip = (reason: CodeNameSkipReason): CodeNameRepairPlan => ({ action: "skip", reason, titles });

  if (row.userShade) return skip("user_or_approved_shade");
  if (row.listings.some((listing) => listing.brandSource)) return skip("brand_store_listing");
  if (titles.length === 0) return skip("no_listing_title");

  const parsed: Array<{ name: string; vendorCode: string | null; listingTitle: string; externalProductId: number }> = [];
  let genericName = false;
  for (const listing of [...row.listings].sort((a, b) => a.externalProductId - b.externalProductId)) {
    const listingTitle = listing.listingTitle?.trim();
    if (!listingTitle) continue;
    const prefixes = [row.brand, listing.rawVendor].filter(
      (value): value is string => typeof value === "string" && value.trim() !== ""
    );
    const title = parseRetailerTitle(listingTitle, listing.brand?.trim() || row.brand, prefixes);
    if (!title || title.isSet) continue;
    const name = stripRetailerExclusiveSuffix(title.shadeName).trim();
    if (!name || isVendorCodeSegment(name) || shadeNameKey(name) === shadeNameKey(row.name)) continue;
    // "Nail Lacquer", "Fall 2024", "Mini" or the brand: a line, collection or size, not a shade name.
    if ([listing.brand, ...prefixes].some((brand) => isGenericRetailerName(name, brand))) {
      genericName = true;
      continue;
    }
    parsed.push({ name, vendorCode: title.vendorCode, listingTitle, externalProductId: listing.externalProductId });
  }
  if (parsed.length === 0) return skip(genericName ? "generic_name" : "title_not_parsed");
  if (new Set(parsed.map((entry) => shadeNameKey(entry.name))).size > 1) return skip("titles_disagree");

  const first = parsed[0];
  return {
    action: "rename",
    toName: first.name,
    vendorCode: parsed.find((entry) => entry.vendorCode)?.vendorCode ?? null,
    listingTitle: first.listingTitle,
    externalProductId: first.externalProductId,
  };
}

export interface CodeNameRepairOptions {
  afterShadeId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
}

export interface CodeNameRename {
  shadeId: number;
  brand: string;
  fromName: string;
  toName: string;
  vendorCode: string | null;
  listingTitle: string;
  holders: number;
  /** Other active or excluded shades of the brand with the new name's key (the name-duplicates job's work). */
  sameNameShadeIds: number[];
}

export interface CodeNameSkip {
  shadeId: number;
  brand: string;
  name: string;
  reason: CodeNameSkipReason;
  titles: string[];
}

export interface CodeNameRepairReport {
  dryRun: boolean;
  /** Code-named shades read in this batch. */
  scanned: number;
  renamed: number;
  /** Renamed shades that now share their name key with another shade of the brand. */
  renamedWithSameNameShade: number;
  renames: CodeNameRename[];
  skipped: CodeNameSkip[];
  /** Pass as `afterShadeId` for the next batch; null when the scan is finished. */
  nextAfterShadeId: number | null;
}

interface QueryClient {
  query<R extends Record<string, any> = any>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface CodeNameRepairDb {
  query: QueryClient["query"];
  transaction<T>(callback: (client: QueryClient) => Promise<T>): Promise<T>;
}

export function parseCodeNameRepairBody(raw: unknown): Omit<CodeNameRepairOptions, "adminUserId"> | string {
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
  if (typeof dryRun !== "boolean") {
    return "dryRun must be a boolean";
  }
  return { afterShadeId, limit, dryRun };
}

class DryRunRollback extends Error {
  constructor() {
    super("Retailer code-name repair dry run (rolled back)");
  }
}

interface CandidateRow {
  shadeId: string;
  brandId: string;
  brand: string;
  name: string;
  userShade: boolean;
  holders: string | number;
  listings: Array<{
    externalProductId: number | string;
    dataSource: string;
    listingTitle: string | null;
    brand: string | null;
    rawVendor: string | null;
    brandSource: boolean;
  }> | null;
}

const CANDIDATE_SELECT_SQL = `SELECT s.shade_id::text AS "shadeId",
            s.brand_id::text AS "brandId",
            b.name_canonical AS brand,
            s.shade_name_canonical AS name,
            (s.created_by_user_id IS NOT NULL OR s.review_status = 'approved') AS "userShade",
            (SELECT count(DISTINCT ui.user_id) FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id) AS holders,
            COALESCE((
              SELECT jsonb_agg(
                       jsonb_build_object(
                         'externalProductId', ep.external_product_id,
                         'dataSource', ds.name,
                         'listingTitle', ep.normalized_json ->> 'listingTitle',
                         'brand', ep.normalized_json ->> 'brand',
                         'rawVendor', ep.raw_json ->> 'vendor',
                         'brandSource', (${isBrandSourceSql("ds.metadata")})
                       )
                       ORDER BY ep.external_product_id
                     )
              FROM shade_source_product ssp
              JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
              JOIN data_source ds ON ds.data_source_id = ep.data_source_id
              WHERE ssp.shade_id = s.shade_id
            ), '[]'::jsonb) AS listings
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id`;

/** A code-named shade the job reads; `$3` is `CODE_NAME_SQL_PATTERN`. */
const CODE_NAMED_SQL = `s.merged_into_shade_id IS NULL
       AND s.status IN ('active', 'excluded')
       AND s.product_line_id IS NULL
       AND s.shade_name_canonical ~ $3`;

function toCodeNamedRow(row: CandidateRow): CodeNamedShadeRow {
  return {
    shadeId: Number(row.shadeId),
    brandId: Number(row.brandId),
    brand: row.brand,
    name: row.name,
    userShade: row.userShade === true,
    holders: Number(row.holders),
    listings: (row.listings ?? []).map((listing) => ({
      externalProductId: Number(listing.externalProductId),
      dataSource: listing.dataSource,
      listingTitle: listing.listingTitle,
      brand: listing.brand,
      rawVendor: listing.rawVendor,
      brandSource: listing.brandSource === true,
    })),
  };
}

export async function runCodeNameRepairBatch(
  db: CodeNameRepairDb,
  options: CodeNameRepairOptions
): Promise<CodeNameRepairReport & { changedShadeIds: number[]; affectedUserIds: number[] }> {
  const report: CodeNameRepairReport = {
    dryRun: options.dryRun,
    scanned: 0,
    renamed: 0,
    renamedWithSameNameShade: 0,
    renames: [],
    skipped: [],
    nextAfterShadeId: null,
  };

  const candidates = await db.query<CandidateRow>(
    `${CANDIDATE_SELECT_SQL}
     WHERE s.shade_id > $1
       AND ${CODE_NAMED_SQL}
     ORDER BY s.shade_id
     LIMIT $2`,
    [options.afterShadeId, options.limit, CODE_NAME_SQL_PATTERN]
  );
  const rows = candidates.rows.map(toCodeNamedRow).filter((row) => isVendorCodeSegment(row.name));
  report.scanned = candidates.rows.length;
  report.nextAfterShadeId =
    candidates.rows.length === options.limit ? Number(candidates.rows[candidates.rows.length - 1].shadeId) : null;
  if (rows.length === 0) return { ...report, changedShadeIds: [], affectedUserIds: [] };

  const planned = rows.map((row) => ({ row, plan: planCodeNameRepair(row) }));
  // Code-named shades of one brand that would take the same name key: none of them is renamed.
  // The brand's code-named shades outside this batch count too, so the answer does not depend on
  // where a batch ends and a dry run says what a real run does.
  const siblings = await db.query<CandidateRow>(
    `${CANDIDATE_SELECT_SQL}
     WHERE s.brand_id = ANY($1::bigint[])
       AND s.shade_id <> ALL($2::bigint[])
       AND ${CODE_NAMED_SQL}
     ORDER BY s.shade_id`,
    [[...new Set(rows.map((row) => row.brandId))], rows.map((row) => row.shadeId), CODE_NAME_SQL_PATTERN]
  );
  const siblingPlans = siblings.rows
    .map(toCodeNamedRow)
    .filter((row) => isVendorCodeSegment(row.name))
    .map((row) => ({ row, plan: planCodeNameRepair(row) }));
  const sharedKey = (row: CodeNamedShadeRow, toName: string) => `${row.brandId}:${shadeNameKey(toName)}`;
  const keyCounts = new Map<string, number>();
  for (const { row, plan } of [...planned, ...siblingPlans]) {
    if (plan.action !== "rename" || shadeNameKey(plan.toName) === "") continue;
    const key = sharedKey(row, plan.toName);
    keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
  }
  const renames: Array<{ row: CodeNamedShadeRow; plan: Extract<CodeNameRepairPlan, { action: "rename" }> }> = [];
  for (const { row, plan } of planned) {
    const skipped = (reason: CodeNameSkipReason, titles: string[]) =>
      report.skipped.push({ shadeId: row.shadeId, brand: row.brand, name: row.name, reason, titles });
    if (plan.action === "skip") skipped(plan.reason, plan.titles);
    else if ((keyCounts.get(sharedKey(row, plan.toName)) ?? 0) > 1) skipped("name_shared_by_code_shades", listingTitles(row));
    else renames.push({ row, plan });
  }
  if (renames.length === 0) return { ...report, changedShadeIds: [], affectedUserIds: [] };

  const apply = async (client: QueryClient) => {
    const changed: number[] = [];
    // Lock the shades, then read and plan them again: a listing or rename that landed since the
    // scan counts, and none can land before the commit (a new listing's foreign key waits too).
    const renameIds = renames.map(({ row }) => row.shadeId);
    await client.query(`SELECT shade_id FROM shade WHERE shade_id = ANY($1::bigint[]) ORDER BY shade_id FOR UPDATE`, [
      renameIds,
    ]);
    const current = await client.query<CandidateRow>(
      `${CANDIDATE_SELECT_SQL}
     WHERE s.shade_id = ANY($1::bigint[])
       AND s.brand_id = ANY($2::bigint[])
       AND ${CODE_NAMED_SQL}`,
      [renameIds, [...new Set(renames.map(({ row }) => row.brandId))], CODE_NAME_SQL_PATTERN]
    );
    const currentRows = new Map(current.rows.map(toCodeNamedRow).map((row) => [row.shadeId, row]));
    for (const { row, plan } of renames) {
      const now = currentRows.get(row.shadeId);
      const nowPlan = now ? planCodeNameRepair(now) : null;
      if (!now || nowPlan?.action !== "rename" || now.brandId !== row.brandId || now.name !== row.name || nowPlan.toName !== plan.toName) {
        report.skipped.push({
          shadeId: row.shadeId,
          brand: row.brand,
          name: row.name,
          reason: nowPlan?.action === "skip" ? nowPlan.reason : "changed_during_run",
          titles: nowPlan?.action === "skip" ? nowPlan.titles : listingTitles(row),
        });
        continue;
      }
      const sameName = await client.query<{ shadeId: string; aliases: string[] | null; storeSkus: string[] | null }>(
        `SELECT shade_id::text AS "shadeId",
                ARRAY(SELECT sa.alias FROM shade_alias sa WHERE sa.shade_id = shade.shade_id) AS aliases,
                ${storeSkusSql("shade.shade_id")} AS "storeSkus"
         FROM shade
         WHERE brand_id = $1
           AND shade_id <> $2
           AND product_line_id IS NULL
           AND merged_into_shade_id IS NULL
           AND status IN ('active', 'excluded')
           AND name_key = shade_name_key($3::text)
           AND name_key <> ''
         ORDER BY shade_id`,
        [row.brandId, row.shadeId, plan.toName]
      );
      const sameNameShadeIds = sameName.rows.map((same) => Number(same.shadeId));
      // Another shade of the brand already has this name under another vendor code (renamed in an
      // earlier batch, or the brand's own): two codes are two polishes, so this one keeps its code,
      // unless the code is a SKU of that shade's brand-store listing: then it is that polish.
      const ownCodes = new Set(
        [recordVendorCodeKey(row.name), recordVendorCodeKey(plan.vendorCode)].filter((code): code is string => code !== null)
      );
      const newKey = shadeNameKey(plan.toName);
      const otherPolish = (same: { aliases: string[] | null; storeSkus: string[] | null }) => {
        const skus = storeSkuKeys(same.storeSkus, newKey);
        if ([...ownCodes].some((code) => skus.has(code))) return false;
        return vendorCodesDiffer(ownCodes, vendorCodeKeys(same.aliases ?? [], newKey, ownCodes));
      };
      if (sameName.rows.some(otherPolish)) {
        report.skipped.push({
          shadeId: row.shadeId,
          brand: row.brand,
          name: row.name,
          reason: "name_shared_by_code_shades",
          titles: listingTitles(row),
        });
        continue;
      }

      // The row is re-checked under the update: a concurrent ingest may have renamed or merged it.
      const updated = await client.query(
        `UPDATE shade
         SET shade_name_canonical = $2, updated_at = now()
         WHERE shade_id = $1
           AND shade_name_canonical = $3
           AND merged_into_shade_id IS NULL`,
        [row.shadeId, plan.toName, row.name]
      );
      if ((updated.rowCount ?? 0) === 0) continue;
      for (const alias of new Set([row.name.trim(), plan.vendorCode?.trim() ?? ""])) {
        if (!alias || alias.toLowerCase() === plan.toName.toLowerCase()) continue;
        await client.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [
          row.shadeId,
          alias,
        ]);
      }
      await client.query(
        `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
         VALUES ($1, NULL, 'shade.catalog_correct', $2::jsonb, $3)`,
        [
          options.adminUserId,
          JSON.stringify({
            shadeId: row.shadeId,
            brand: { id: row.brandId, name: row.brand },
            name: { from: row.name, to: plan.toName },
            vendorCode: plan.vendorCode,
            listingTitle: plan.listingTitle,
            externalProductId: plan.externalProductId,
            sameNameShadeIds,
          }),
          AUDIT_NOTE,
        ]
      );
      report.renamed += 1;
      if (sameNameShadeIds.length > 0) report.renamedWithSameNameShade += 1;
      report.renames.push({
        shadeId: row.shadeId,
        brand: row.brand,
        fromName: row.name,
        toName: plan.toName,
        vendorCode: plan.vendorCode,
        listingTitle: plan.listingTitle,
        holders: row.holders,
        sameNameShadeIds,
      });
      changed.push(row.shadeId);
    }
    const holders =
      changed.length === 0
        ? { rows: [] as Array<{ userId: string }> }
        : await client.query<{ userId: string }>(
            `SELECT DISTINCT user_id::text AS "userId" FROM user_inventory_item WHERE shade_id = ANY($1::bigint[])`,
            [changed]
          );
    return { changedShadeIds: changed, affectedUserIds: holders.rows.map((holder) => Number(holder.userId)) };
  };

  if (!options.dryRun) {
    const outcome = await db.transaction(apply);
    return { ...report, ...outcome };
  }
  try {
    await db.transaction(async (client) => {
      await apply(client);
      throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return { ...report, changedShadeIds: [], affectedUserIds: [] };
}
