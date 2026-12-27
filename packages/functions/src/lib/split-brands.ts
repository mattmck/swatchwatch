/**
 * Catalog cleanup: merge the shades left under another spelling of a brand ("CG", "ColorClub") into
 * the same polish under the brand itself.
 *
 * An import corrects the shades it has a listing for (lib/brand-store-correction.ts), so what is
 * left under the old spelling are copies no store lists any more; the same-name job
 * (lib/name-duplicates.ts) compares inside one brand and never sees them.
 *
 * Rules:
 * - Which brand is a spelling of which comes only from `metadata.vendorAliases` of brand-store
 *   sources: the brand named by an alias's key is merged into the one named by its value. A
 *   retailer's aliases do not count, nor do aliases that name something else than a spelling
 *   (`NOT_SPELLINGS`). A spelling that two stores give to different brands, or whose brand does not
 *   exist, is listed and skipped.
 * - A shade merges only into the ONE active shade of the brand with the same `name_key`. None, or
 *   several, and it stays and is listed. The shade under the brand itself always survives.
 * - Two shades that brand stores list today are two products (a re-release, a second line): the old
 *   one stays (`listed_by_a_brand_store`). So does one that the store of another brand lists, or
 *   once did. An import, or a person, decides those.
 * - Every spelling of one brand in a batch is planned together, so copies that disagree with each
 *   other all stay when the survivor cannot decide between them.
 * - Every other rule is the same-name job's (`planNameDuplicateMerges`): shades a user created or an
 *   admin edited stay, and so do pairs whose category, name words, product line, vendor code or
 *   detected color differ, or that hold two nail photos of one user. Merges, audit events and the
 *   finishes and color a survivor may take go through the same code (`applyShadeMerges`).
 * - No shade or brand is deleted; the old brand row stays for its retired shades.
 * A dry run (the default) runs the same statements and rolls them back. Keyset-paginated over the
 * old spelling's `brand_id`; idempotent.
 */
import {
  applyShadeMerges,
  eligibleSql,
  emptyMergeTotals,
  loadShadeRows,
  planNameDuplicateMerges,
  type KeptNameDuplicate,
  type NameDuplicateDb,
  type NameDuplicateDeps,
  type NameDuplicateKeepReason,
  type NameDuplicateShadeRow,
  type PlannedNameDuplicateMerge,
  type QueryClient,
  type ShadeMergeTotals,
} from "./name-duplicates";
import { mergeShadeInto } from "./shade-review";
import { isBrandSourceSql } from "./source-settings";

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 50;
const REQUEST_FIELDS: ReadonlySet<string> = new Set(["afterBrandId", "limit", "dryRun"]);
const MERGE_NOTE = "Split brand cleanup";
/**
 * Aliases right for an import of their own store but no spelling of its brand: a shop's default
 * name, which any store can carry, and gel lines, whose shades are other products than the lacquer
 * of the same name.
 */
const NOT_SPELLINGS: readonly string[] = ["my store", "olive & june gel", "camelia beauty"];

export interface SplitBrandOptions {
  afterBrandId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
}

/** A shade under the old spelling that stays because no single twin was found. */
export interface UnpairedSplitShade {
  shadeId: number;
  name: string;
  fromBrand: string;
  brand: string;
  /** Users with it in their inventory, any status. */
  holders: number;
  /** The brand's shades of the same name; empty when it has none. */
  twinShadeIds: number[];
}

/** `KeptNameDuplicate`, or a shade a brand store lists (see the rules). */
export type KeptSplitShade = Omit<KeptNameDuplicate, "reason"> & {
  fromBrand: string;
  reason: NameDuplicateKeepReason | "listed_by_a_brand_store";
};

export interface SplitBrandReport extends ShadeMergeTotals {
  dryRun: boolean;
  /** Old spellings with shades left. */
  scannedBrands: number;
  /** Active shades under them before the batch. */
  shadesScanned: number;
  /** Shades with no twin or several (`unpairedShades`). */
  unpaired: number;
  merges: (PlannedNameDuplicateMerge & { fromBrand: string })[];
  keptShades: KeptSplitShade[];
  unpairedShades: UnpairedSplitShade[];
  /** Spellings whose alias names a brand that does not exist (`targets` empty), or that two stores give to different brands. */
  skippedBrands: { brandId: number; brand: string; targets: string[] }[];
  nextAfterBrandId: number | null;
}

export function parseSplitBrandBody(raw: unknown): Omit<SplitBrandOptions, "adminUserId"> | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const unknown = Object.keys(body).filter((key) => !REQUEST_FIELDS.has(key));
  if (unknown.length > 0) return `Unknown field ${unknown.join(", ")}: use ${[...REQUEST_FIELDS].join(", ")}`;
  const afterBrandId = body.afterBrandId ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterBrandId !== "number" || !Number.isSafeInteger(afterBrandId) || afterBrandId < 0) {
    return "afterBrandId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") {
    return "dryRun must be a boolean";
  }
  return { afterBrandId, limit, dryRun };
}

/** What brand stores say about the shades of a brand and its old spellings. */
export interface BrandStoreListings {
  /** Shades a brand store lists today (a listing it dropped does not count). */
  live: ReadonlySet<number>;
  /** Shades the store of another brand lists, or once did. */
  otherBrand: ReadonlySet<number>;
}

/**
 * Pairs each shade of the old spelling with the brand's one shade of the same name. Pure; the
 * returned rows go to `planNameDuplicateMerges`, which picks a group's only `brand_store` shade as the
 * survivor, so the brand's own shade is marked that and the old copies are not.
 */
export function pairSplitBrandShades(
  oldRows: readonly NameDuplicateShadeRow[],
  brandRows: readonly NameDuplicateShadeRow[],
  listings: BrandStoreListings = { live: new Set(), otherBrand: new Set() }
): {
  rows: NameDuplicateShadeRow[];
  unpaired: { row: NameDuplicateShadeRow; twinShadeIds: number[] }[];
  /** Old shades that stay because a brand store lists them; protected in `rows`, so the plan keeps them. */
  listed: Set<number>;
} {
  const byKey = new Map<string, NameDuplicateShadeRow[]>();
  for (const row of brandRows) byKey.set(row.nameKey, [...(byKey.get(row.nameKey) ?? []), row]);

  const twins = new Map<number, NameDuplicateShadeRow>();
  const copies: NameDuplicateShadeRow[] = [];
  const unpaired: { row: NameDuplicateShadeRow; twinShadeIds: number[] }[] = [];
  const listed = new Set<number>();
  for (const row of oldRows) {
    const found = byKey.get(row.nameKey) ?? [];
    if (found.length !== 1) {
      unpaired.push({ row, twinShadeIds: found.map((twin) => twin.shadeId) });
      continue;
    }
    const twin = found[0];
    const stays = listings.otherBrand.has(row.shadeId) || (listings.live.has(row.shadeId) && listings.live.has(twin.shadeId));
    if (stays) listed.add(row.shadeId);
    twins.set(twin.shadeId, { ...twin, authority: "brand_store" });
    copies.push({ ...row, brandId: twin.brandId, brand: twin.brand, authority: "retailer", userShade: row.userShade || stays });
  }
  return { rows: [...twins.values(), ...copies], unpaired, listed };
}

class DryRunRollback extends Error {
  constructor() {
    super("Split brand cleanup dry run (rolled back)");
  }
}

/** Case and spacing folded the way an import matches a vendor to an alias. */
function vendorKeySql(sql: string): string {
  return `lower(btrim(regexp_replace(${sql}, '\\s+', ' ', 'g')))`;
}

export async function runSplitBrandBatch(
  db: NameDuplicateDb,
  options: SplitBrandOptions,
  deps: NameDuplicateDeps = { merge: mergeShadeInto }
): Promise<SplitBrandReport & { changedShadeIds: number[]; affectedUserIds: number[] }> {
  const report: SplitBrandReport = {
    dryRun: options.dryRun,
    scannedBrands: 0,
    shadesScanned: 0,
    unpaired: 0,
    ...emptyMergeTotals(),
    merges: [],
    keptShades: [],
    unpairedShades: [],
    skippedBrands: [],
    nextAfterBrandId: null,
  };
  const nothing = { changedShadeIds: [] as number[], affectedUserIds: [] as number[] };

  const found = await db.query<{
    brandId: string;
    brand: string;
    targetIds: (string | null)[];
    targets: (string | null)[];
    sourceIds: string[];
  }>(
    `SELECT old.brand_id::text AS "brandId",
            old.name_canonical AS brand,
            array_agg(DISTINCT target.brand_id::text) AS "targetIds",
            array_agg(DISTINCT target.name_canonical) AS targets,
            array_agg(DISTINCT ds.data_source_id::text) AS "sourceIds"
     FROM data_source ds
     CROSS JOIN LATERAL jsonb_each_text(
       CASE WHEN jsonb_typeof(ds.metadata -> 'vendorAliases') = 'object' THEN ds.metadata -> 'vendorAliases' ELSE '{}'::jsonb END
     ) AS spelling(vendor, brand)
     JOIN brand old ON ${vendorKeySql("old.name_canonical")} = ${vendorKeySql("spelling.vendor")}
     LEFT JOIN brand target ON ${vendorKeySql("target.name_canonical")} = ${vendorKeySql("spelling.brand")}
     WHERE old.brand_id > $1
       AND ${isBrandSourceSql("ds.metadata")}
       AND ${vendorKeySql("spelling.vendor")} <> ${vendorKeySql("spelling.brand")}
       AND ${vendorKeySql("spelling.vendor")} <> ALL($3::text[])
       AND EXISTS (SELECT 1 FROM shade s WHERE s.brand_id = old.brand_id AND ${eligibleSql("s")})
     GROUP BY old.brand_id, old.name_canonical
     ORDER BY old.brand_id
     LIMIT $2`,
    [options.afterBrandId, options.limit, NOT_SPELLINGS]
  );
  report.scannedBrands = found.rows.length;
  report.nextAfterBrandId = found.rows.length === options.limit ? Number(found.rows[found.rows.length - 1].brandId) : null;
  /** The spellings of each brand. */
  const groups = new Map<number, { brand: string; spellings: Map<number, string>; sourceIds: number[] }>();
  for (const row of found.rows) {
    const targets = row.targets.filter((name): name is string => name !== null);
    if (row.targetIds.length !== 1 || row.targetIds[0] === null) {
      const missing = row.targetIds.includes(null);
      report.skippedBrands.push({ brandId: Number(row.brandId), brand: row.brand, targets: missing ? [] : targets });
      continue;
    }
    const brandId = Number(row.targetIds[0]);
    const group = groups.get(brandId) ?? { brand: targets[0], spellings: new Map<number, string>(), sourceIds: [] };
    group.spellings.set(Number(row.brandId), row.brand);
    group.sourceIds.push(...row.sourceIds.map(Number));
    groups.set(brandId, group);
  }
  if (groups.size === 0) return { ...report, ...nothing };

  const apply = async (client: QueryClient) => {
    const changed = new Set<number>();
    const users = new Set<number>();
    for (const [brandId, { brand, spellings, sourceIds }] of groups) {
      const shades = await loadShadeRows(client, { wholeBrandIds: [...spellings.keys(), brandId] });
      const byId = new Map(shades.map((row) => [row.shadeId, row]));
      const spellingOf = (shadeId: number) => spellings.get(byId.get(shadeId)?.brandId ?? 0) ?? "";
      const oldRows = shades.filter((row) => row.brandId !== brandId);
      const listingRows = await client.query<{ shadeId: string; live: boolean; otherBrand: boolean }>(
        `SELECT ssp.shade_id::text AS "shadeId",
                bool_or(ep.missing_since IS NULL) AS live,
                bool_or(ds.data_source_id <> ALL($2::bigint[])) AS "otherBrand"
         FROM shade_source_product ssp
         JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
         JOIN data_source ds ON ds.data_source_id = ep.data_source_id
         WHERE ssp.shade_id = ANY($1::bigint[])
           AND ${isBrandSourceSql("ds.metadata")}
         GROUP BY ssp.shade_id`,
        [shades.map((row) => row.shadeId), sourceIds]
      );
      const { rows, unpaired, listed } = pairSplitBrandShades(
        oldRows,
        shades.filter((row) => row.brandId === brandId),
        {
          live: new Set(listingRows.rows.filter((row) => row.live).map((row) => Number(row.shadeId))),
          otherBrand: new Set(listingRows.rows.filter((row) => row.otherBrand).map((row) => Number(row.shadeId))),
        }
      );
      report.shadesScanned += oldRows.length;
      report.unpaired += unpaired.length;
      report.unpairedShades.push(
        ...unpaired.map(({ row, twinShadeIds }) => ({
          shadeId: row.shadeId,
          name: row.name,
          fromBrand: spellingOf(row.shadeId),
          brand,
          holders: row.holders,
          twinShadeIds,
        }))
      );
      const plan = planNameDuplicateMerges(rows);
      for (const merge of plan.merges) {
        // The plan was told the brand's own shade is the store's; say so when only retailers list it.
        const twin = byId.get(merge.targetShadeId);
        if (twin?.authority !== "retailer" && twin?.hasBrandListing) continue;
        merge.reason = "retailer_copy";
        merge.review.push("no_brand_store_shade");
      }
      const outcome = await applyShadeMerges(client, plan.merges, rows, {
        adminUserId: options.adminUserId,
        note: MERGE_NOTE,
        mergeNote: (merge) => `${MERGE_NOTE}: ${spellingOf(merge.sourceShadeId)}`,
        merge: deps.merge,
        totals: report,
      });
      report.merges.push(...outcome.merges.map((merge) => ({ ...merge, fromBrand: spellingOf(merge.sourceShadeId) })));
      report.keptShades.push(
        ...[...plan.kept, ...outcome.kept].map((shade) => ({
          ...shade,
          reason: listed.has(shade.shadeId) ? ("listed_by_a_brand_store" as const) : shade.reason,
          fromBrand: spellingOf(shade.shadeId),
        }))
      );
      for (const id of outcome.changedShadeIds) changed.add(id);
      for (const id of outcome.affectedUserIds) users.add(id);
    }
    report.keptShades.sort((a, b) => a.shadeId - b.shadeId);
    return {
      changedShadeIds: [...changed].sort((a, b) => a - b),
      affectedUserIds: [...users].sort((a, b) => a - b),
    };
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
  return { ...report, ...nothing };
}

