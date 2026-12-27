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
 *   retailer's aliases do not count. A spelling two stores give to different brands is skipped.
 * - A shade merges only into the ONE active shade of the brand with the same `name_key`. None, or
 *   several, and it stays and is listed. The shade under the brand itself always survives.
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
  type NameDuplicateShadeRow,
  type PlannedNameDuplicateMerge,
  type ShadeMergeTotals,
} from "./name-duplicates";
import { mergeShadeInto } from "./shade-review";
import { isBrandSourceSql } from "./source-settings";

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 50;
const REQUEST_FIELDS: ReadonlySet<string> = new Set(["afterBrandId", "limit", "dryRun"]);
const MERGE_NOTE = "Split brand cleanup";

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

export interface SplitBrandReport extends ShadeMergeTotals {
  dryRun: boolean;
  /** Old spellings with shades left. */
  scannedBrands: number;
  /** Active shades under them before the batch. */
  shadesScanned: number;
  /** Shades with no twin or several (`unpairedShades`). */
  unpaired: number;
  merges: (PlannedNameDuplicateMerge & { fromBrand: string })[];
  keptShades: (KeptNameDuplicate & { fromBrand: string })[];
  unpairedShades: UnpairedSplitShade[];
  /** Spellings that two stores give to different brands. */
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

/**
 * Pairs each shade of the old spelling with the brand's one shade of the same name. Pure; the
 * returned rows go to `planNameDuplicateMerges`, which picks a group's only `brand_store` shade as the
 * survivor, so the brand's own shade is marked that and the old copies are not.
 */
export function pairSplitBrandShades(
  oldRows: readonly NameDuplicateShadeRow[],
  brandRows: readonly NameDuplicateShadeRow[]
): { rows: NameDuplicateShadeRow[]; unpaired: { row: NameDuplicateShadeRow; twinShadeIds: number[] }[] } {
  const byKey = new Map<string, NameDuplicateShadeRow[]>();
  for (const row of brandRows) byKey.set(row.nameKey, [...(byKey.get(row.nameKey) ?? []), row]);

  const twins = new Map<number, NameDuplicateShadeRow>();
  const copies: NameDuplicateShadeRow[] = [];
  const unpaired: { row: NameDuplicateShadeRow; twinShadeIds: number[] }[] = [];
  for (const row of oldRows) {
    const found = byKey.get(row.nameKey) ?? [];
    if (found.length !== 1) {
      unpaired.push({ row, twinShadeIds: found.map((twin) => twin.shadeId) });
      continue;
    }
    const twin = found[0];
    twins.set(twin.shadeId, { ...twin, authority: "brand_store" });
    copies.push({ ...row, brandId: twin.brandId, brand: twin.brand, authority: "retailer" });
  }
  return { rows: [...twins.values(), ...copies], unpaired };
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

  const found = await db.query<{ brandId: string; brand: string; targetIds: string[]; targets: string[] }>(
    `SELECT old.brand_id::text AS "brandId",
            old.name_canonical AS brand,
            array_agg(DISTINCT target.brand_id::text) AS "targetIds",
            array_agg(DISTINCT target.name_canonical) AS targets
     FROM data_source ds
     CROSS JOIN LATERAL jsonb_each_text(
       CASE WHEN jsonb_typeof(ds.metadata -> 'vendorAliases') = 'object' THEN ds.metadata -> 'vendorAliases' ELSE '{}'::jsonb END
     ) AS spelling(vendor, brand)
     JOIN brand old ON ${vendorKeySql("old.name_canonical")} = ${vendorKeySql("spelling.vendor")}
     JOIN brand target ON target.name_canonical = spelling.brand AND target.brand_id <> old.brand_id
     WHERE old.brand_id > $1
       AND ${isBrandSourceSql("ds.metadata")}
       AND EXISTS (SELECT 1 FROM shade s WHERE s.brand_id = old.brand_id AND ${eligibleSql("s")})
     GROUP BY old.brand_id, old.name_canonical
     ORDER BY old.brand_id
     LIMIT $2`,
    [options.afterBrandId, options.limit]
  );
  report.scannedBrands = found.rows.length;
  report.nextAfterBrandId = found.rows.length === options.limit ? Number(found.rows[found.rows.length - 1].brandId) : null;
  for (const row of found.rows) {
    if (row.targetIds.length > 1) report.skippedBrands.push({ brandId: Number(row.brandId), brand: row.brand, targets: row.targets });
  }
  const pairs = found.rows
    .filter((row) => row.targetIds.length === 1)
    .map((row) => ({ oldId: Number(row.brandId), oldName: row.brand, brandId: Number(row.targetIds[0]), brand: row.targets[0] }));
  if (pairs.length === 0) return { ...report, ...nothing };

  const apply = async (client: Parameters<Parameters<NameDuplicateDb["transaction"]>[0]>[0]) => {
    const changed = new Set<number>();
    const users = new Set<number>();
    for (const pair of pairs) {
      const shades = await loadShadeRows(client, { wholeBrandIds: [pair.oldId, pair.brandId] });
      const oldRows = shades.filter((row) => row.brandId === pair.oldId);
      const { rows, unpaired } = pairSplitBrandShades(oldRows, shades.filter((row) => row.brandId === pair.brandId));
      report.shadesScanned += oldRows.length;
      report.unpaired += unpaired.length;
      report.unpairedShades.push(
        ...unpaired.map(({ row, twinShadeIds }) => ({
          shadeId: row.shadeId,
          name: row.name,
          fromBrand: pair.oldName,
          brand: pair.brand,
          holders: row.holders,
          twinShadeIds,
        }))
      );
      const plan = planNameDuplicateMerges(rows);
      const outcome = await applyShadeMerges(client, plan.merges, rows, {
        adminUserId: options.adminUserId,
        note: MERGE_NOTE,
        mergeNote: () => `${MERGE_NOTE}: ${pair.oldName}`,
        merge: deps.merge,
        totals: report,
      });
      report.merges.push(...outcome.merges.map((merge) => ({ ...merge, fromBrand: pair.oldName })));
      report.keptShades.push(...[...plan.kept, ...outcome.kept].map((shade) => ({ ...shade, fromBrand: pair.oldName })));
      for (const id of outcome.changedShadeIds) changed.add(id);
      for (const id of outcome.affectedUserIds) users.add(id);
    }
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

