/**
 * Catalog cleanup: merge the duplicate shades a brand has under one name key (#552).
 *
 * Before `shade.name_key` the ingestion lookup compared names by case and spacing only and let a
 * retailer's guessed finishes veto a match, so a retailer or feed listing made a second shade for
 * a polish the brand store had already supplied (ILNP "Curtain Call": 13716 from the brand store,
 * 14476 from a retailer). The lookup is fixed; this job merges the copies that exist.
 *
 * Rules (one brand at a time; `planNameDuplicateMerges` is the pure part):
 * - A group is the brand's `active`, unmerged shades with no product line and one non-empty
 *   `name_key`. Excluded and user-submitted shades are never in a group.
 * - The survivor is the group's one brand-store shade (`catalog_authority = 'brand_store'`).
 *   Several brand-store shades with one key are the store's own listings (a re-release, a second
 *   line): the whole group is skipped and listed for a person to look at.
 * - With no brand-store shade the retailer copies fold into one of them: a protected shade first
 *   (below), then the most holders, then the lowest id.
 * - A shade is never merged away when a user created it or an admin approved it from the review
 *   queue, or when it carries an admin edit (admin category or finishes, a promoted manual-label
 *   hex). It stays and is listed.
 * - Differing vendor codes keep shades apart (`vendorCodesDiffer` over their aliases): a copy
 *   whose codes differ from the survivor's stays, and so do copies whose codes differ from each
 *   other when the survivor has no code to decide between them (OPI's `NLN25` and `ISLN25`).
 * - A copy with another product category than the survivor stays.
 * - Merges go through `mergeShadeInto` (`sourceKind: "catalog"`): inventory (higher status kept),
 *   mani log, wear events, aliases (the copy's name becomes one), SKUs and their barcodes, catalog
 *   images, every vendor listing and learned barcodes move; the copy is retired as `excluded` +
 *   `merged` with `merged_into_shade_id`. The job also re-points eval-sample references
 *   (`bottle_eval_sample`, `color_training_sample`; a manual hex label only when the survivor has
 *   none). The survivor's name, finishes, hexes and category never change (#224), and no shade is
 *   ever deleted.
 * - The survivor keeps its product image: when it already has a `source_product` swatch, the
 *   copy's product swatch arrives as a `source_gallery` swatch (dropped when the survivor already
 *   links that image), so a retailer's picture never replaces the brand store's and the retailer
 *   stays fill-only on the shade. A survivor without a product image takes the copy's.
 * - Every merge writes an `admin_audit_event` (`shade.catalog_merge`) in the same transaction.
 * A dry run (the default) runs the same statements and rolls them back, so its report is exact.
 * Keyset-paginated over `brand_id` (only brands that have a duplicate group); idempotent.
 */
import type { PoolClient } from "pg";
import { vendorCodeKeys, vendorCodesDiffer } from "./same-name-candidates";
import { mergeShadeInto, type MergeShadeOptions, type MergeShadeOutcome } from "./shade-review";

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 100;
const MERGE_NOTE = "Name-key dedupe (#552)";

export type CatalogAuthority = "brand_store" | "retailer";

export interface NameDuplicateShadeRow {
  shadeId: number;
  brandId: number;
  brand: string;
  name: string;
  /** `shade.name_key`. */
  nameKey: string;
  productCategory: string;
  authority: CatalogAuthority;
  /** Created by a user or approved from the review queue. */
  userShade: boolean;
  /** Admin category or finishes, or a promoted manual-label hex. */
  adminEdit: boolean;
  /** Distinct users with an inventory row for the shade. */
  holders: number;
  /** Every `shade_alias`; only vendor codes are read. */
  aliases: readonly string[];
}

export type NameDuplicateMergeReason = "brand_store_shade" | "retailer_copy";

export interface PlannedNameDuplicateMerge {
  brand: string;
  key: string;
  sourceShadeId: number;
  sourceName: string;
  targetShadeId: number;
  targetName: string;
  reason: NameDuplicateMergeReason;
}

export type NameDuplicateKeepReason =
  | "user_or_approved_shade"
  | "admin_edit"
  | "category_mismatch"
  | "vendor_code_differs"
  /** Found by the batch step, not the plan: a user has a nail photo on both copies. */
  | "nail_photos_on_both";

/** A same-key shade that stays beside the survivor. */
export interface KeptNameDuplicate {
  brand: string;
  key: string;
  shadeId: number;
  name: string;
  /** The group's survivor it was not merged into. */
  targetShadeId: number;
  reason: NameDuplicateKeepReason;
}

export type NameDuplicateSkipReason = "several_brand_store_shades";

export interface SkippedNameDuplicateGroup {
  brand: string;
  key: string;
  shadeIds: number[];
  reason: NameDuplicateSkipReason;
}

function protectedReason(row: NameDuplicateShadeRow): NameDuplicateKeepReason | null {
  if (row.userShade) return "user_or_approved_shade";
  if (row.adminEdit) return "admin_edit";
  return null;
}

/** Which same-key shades merge into which. Pure; `rows` are the eligible shades of whole brands. */
export function planNameDuplicateMerges(rows: readonly NameDuplicateShadeRow[]): {
  groups: number;
  merges: PlannedNameDuplicateMerge[];
  kept: KeptNameDuplicate[];
  skipped: SkippedNameDuplicateGroup[];
} {
  const byKey = new Map<string, NameDuplicateShadeRow[]>();
  for (const row of rows) {
    if (!row.nameKey) continue;
    const groupKey = `${row.brandId}\u0000${row.nameKey}`;
    const group = byKey.get(groupKey) ?? [];
    group.push(row);
    byKey.set(groupKey, group);
  }

  let groups = 0;
  const merges: PlannedNameDuplicateMerge[] = [];
  const kept: KeptNameDuplicate[] = [];
  const skipped: SkippedNameDuplicateGroup[] = [];
  for (const unsorted of byKey.values()) {
    if (unsorted.length < 2) continue;
    groups += 1;
    const group = [...unsorted].sort((a, b) => a.shadeId - b.shadeId);
    const { brand, nameKey: key } = group[0];

    const brandStore = group.filter((row) => row.authority === "brand_store");
    if (brandStore.length > 1) {
      skipped.push({ brand, key, shadeIds: group.map((row) => row.shadeId), reason: "several_brand_store_shades" });
      continue;
    }
    const target =
      brandStore[0] ??
      [...group].sort(
        (a, b) =>
          Number(protectedReason(b) !== null) - Number(protectedReason(a) !== null) ||
          b.holders - a.holders ||
          a.shadeId - b.shadeId
      )[0];
    const reason: NameDuplicateMergeReason = brandStore.length === 1 ? "brand_store_shade" : "retailer_copy";
    const targetCodes = vendorCodeKeys(target.aliases);

    const keep = (row: NameDuplicateShadeRow, why: NameDuplicateKeepReason) =>
      kept.push({ brand, key, shadeId: row.shadeId, name: row.name, targetShadeId: target.shadeId, reason: why });

    // Every same-category copy, protected ones too: what a copy's codes are compared with.
    const copies = group
      .filter((row) => row.shadeId !== target.shadeId && row.productCategory === target.productCategory)
      .map((row) => ({ row, codes: vendorCodeKeys(row.aliases) }));
    const mergeable: Array<{ row: NameDuplicateShadeRow; codes: Set<string> }> = [];
    for (const row of group) {
      if (row.shadeId === target.shadeId) continue;
      const guarded = protectedReason(row);
      if (guarded) {
        keep(row, guarded);
        continue;
      }
      if (row.productCategory !== target.productCategory) {
        keep(row, "category_mismatch");
        continue;
      }
      const codes = vendorCodeKeys(row.aliases);
      if (vendorCodesDiffer(codes, targetCodes)) {
        keep(row, "vendor_code_differs");
        continue;
      }
      mergeable.push({ row, codes });
    }

    for (const { row, codes } of mergeable) {
      // The survivor has no code in common with this copy to say which product it is, and another
      // copy (a protected one counts) carries a different code: two products share the name, so
      // this one is not folded in.
      const sharesTargetCode = [...codes].some((code) => targetCodes.has(code));
      const conflicts =
        !sharesTargetCode && copies.some((other) => other.row !== row && vendorCodesDiffer(codes, other.codes));
      if (conflicts) {
        keep(row, "vendor_code_differs");
        continue;
      }
      merges.push({
        brand,
        key,
        sourceShadeId: row.shadeId,
        sourceName: row.name,
        targetShadeId: target.shadeId,
        targetName: target.name,
        reason,
      });
    }
  }
  merges.sort((a, b) => a.targetShadeId - b.targetShadeId || a.sourceShadeId - b.sourceShadeId);
  kept.sort((a, b) => a.shadeId - b.shadeId);
  skipped.sort((a, b) => a.shadeIds[0] - b.shadeIds[0]);
  return { groups, merges, kept, skipped };
}

export interface NameDuplicateOptions {
  afterBrandId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
}

export interface NameDuplicateReport {
  dryRun: boolean;
  scannedBrands: number;
  /** Same-key groups of two or more shades in the scanned brands. */
  duplicateGroups: number;
  merged: number;
  mergedIntoBrandStoreShades: number;
  /** Inventory rows re-pointed or combined by the merges. */
  inventoryRowsMoved: number;
  /** Vendor listings (`shade_source_product`) moved to a survivor. */
  listingsMoved: number;
  /** Eval-sample references (bottle eval samples, color training samples) re-pointed. */
  evalSamplesMoved: number;
  merges: PlannedNameDuplicateMerge[];
  keptShades: KeptNameDuplicate[];
  skippedGroups: SkippedNameDuplicateGroup[];
  /** Pass as `afterBrandId` for the next batch; null when the scan is finished. */
  nextAfterBrandId: number | null;
}

interface QueryClient {
  query<R extends Record<string, any> = any>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface NameDuplicateDb {
  query: QueryClient["query"];
  transaction<T>(callback: (client: QueryClient) => Promise<T>): Promise<T>;
}

export interface NameDuplicateDeps {
  merge: (client: PoolClient, options: MergeShadeOptions) => Promise<MergeShadeOutcome>;
}

export function parseNameDuplicateBody(raw: unknown): Omit<NameDuplicateOptions, "adminUserId"> | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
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

class DryRunRollback extends Error {
  constructor() {
    super("Name-key dedupe dry run (rolled back)");
  }
}

/** SQL predicate: shade `alias` can be in a duplicate group. */
function eligibleSql(alias: string): string {
  return `${alias}.merged_into_shade_id IS NULL
       AND ${alias}.status = 'active'
       AND ${alias}.product_line_id IS NULL
       AND ${alias}.name_key <> ''`;
}

/**
 * Re-points the eval-sample references `mergeShadeInto` leaves on the retired shade. A shade has
 * at most one manual hex label (`idx_color_training_manual_shade`), so the copy's moves only when
 * the survivor has none; otherwise it stays on the retired row.
 */
async function moveEvalSamples(client: QueryClient, sourceShadeId: number, targetShadeId: number): Promise<number> {
  const bottle = await client.query(`UPDATE bottle_eval_sample SET shade_id = $2 WHERE shade_id = $1`, [
    sourceShadeId,
    targetShadeId,
  ]);
  const training = await client.query(
    `UPDATE color_training_sample AS src
     SET shade_id = $2
     WHERE src.shade_id = $1
       AND (
         src.source_type <> 'manual'
         OR NOT EXISTS (
           SELECT 1 FROM color_training_sample existing
           WHERE existing.shade_id = $2 AND existing.source_type = 'manual'
         )
       )`,
    [sourceShadeId, targetShadeId]
  );
  return (bottle.rowCount ?? 0) + (training.rowCount ?? 0);
}

/** The `source_product` swatches of a shade (its product image; ingestion keeps one, the newest shows). */
async function productSwatchIds(client: QueryClient, shadeId: number): Promise<number[]> {
  const swatches = await client.query<{ swatchId: string }>(
    `SELECT swatch_id::text AS "swatchId" FROM swatch WHERE shade_id = $1 AND swatch_type = 'source_product' ORDER BY swatch_id`,
    [shadeId]
  );
  return swatches.rows.map((row) => Number(row.swatchId));
}

/**
 * After a merge into a survivor that had a product image: the copy's product swatches that moved
 * become gallery swatches, and one whose image the survivor already links is dropped (the
 * `image_asset` stays). Returns how many swatches were demoted or dropped.
 */
async function keepSurvivorProductImage(
  client: QueryClient,
  movedProductSwatchIds: readonly number[],
  targetShadeId: number
): Promise<number> {
  if (movedProductSwatchIds.length === 0) return 0;
  const demoted = await client.query(
    `UPDATE swatch
     SET swatch_type = 'source_gallery'
     WHERE swatch_id = ANY($1::bigint[])
       AND shade_id = $2
       AND swatch_type = 'source_product'`,
    [movedProductSwatchIds, targetShadeId]
  );
  await client.query(
    `DELETE FROM swatch AS moved
     USING swatch AS existing
     WHERE moved.swatch_id = ANY($1::bigint[])
       AND moved.shade_id = $2
       AND existing.shade_id = moved.shade_id
       AND existing.image_id_original = moved.image_id_original
       AND existing.swatch_id <> moved.swatch_id
       AND (NOT (existing.swatch_id = ANY($1::bigint[])) OR existing.swatch_id < moved.swatch_id)`,
    [movedProductSwatchIds, targetShadeId]
  );
  return demoted.rowCount ?? 0;
}

/**
 * True when some user holds both shades and has a nail photo on each inventory row. An inventory
 * row has one photo (`inventory_nail_photo.inventory_item_id` is its primary key), so combining
 * the two rows cannot keep both: the copy stays until someone decides which photo to keep.
 */
async function nailPhotosOnBoth(client: QueryClient, sourceShadeId: number, targetShadeId: number): Promise<boolean> {
  const both = await client.query(
    `SELECT 1
     FROM user_inventory_item s
     JOIN user_inventory_item t ON t.user_id = s.user_id AND t.shade_id = $2
     JOIN inventory_nail_photo sp ON sp.inventory_item_id = s.inventory_item_id
     JOIN inventory_nail_photo tp ON tp.inventory_item_id = t.inventory_item_id
     WHERE s.shade_id = $1
     LIMIT 1`,
    [sourceShadeId, targetShadeId]
  );
  return both.rows.length > 0;
}

export async function runNameDuplicateBatch(
  db: NameDuplicateDb,
  options: NameDuplicateOptions,
  deps: NameDuplicateDeps = { merge: mergeShadeInto }
): Promise<NameDuplicateReport & { changedShadeIds: number[]; affectedUserIds: number[] }> {
  const report: NameDuplicateReport = {
    dryRun: options.dryRun,
    scannedBrands: 0,
    duplicateGroups: 0,
    merged: 0,
    mergedIntoBrandStoreShades: 0,
    inventoryRowsMoved: 0,
    listingsMoved: 0,
    evalSamplesMoved: 0,
    merges: [],
    keptShades: [],
    skippedGroups: [],
    nextAfterBrandId: null,
  };
  const nothing = { changedShadeIds: [] as number[], affectedUserIds: [] as number[] };

  // Order by the numeric id (not its text form): the cursor is compared numerically.
  const brands = await db.query<{ brandId: string | number }>(
    `SELECT d.brand_id AS "brandId"
     FROM (
       SELECT s.brand_id
       FROM shade s
       WHERE s.brand_id > $1
         AND ${eligibleSql("s")}
       GROUP BY s.brand_id, s.name_key
       HAVING count(*) > 1
     ) d
     GROUP BY d.brand_id
     ORDER BY d.brand_id
     LIMIT $2`,
    [options.afterBrandId, options.limit]
  );
  const brandIds = brands.rows.map((row) => Number(row.brandId));
  report.scannedBrands = brandIds.length;
  report.nextAfterBrandId = brandIds.length === options.limit ? brandIds[brandIds.length - 1] : null;
  if (brandIds.length === 0) return { ...report, ...nothing };

  const apply = async (client: QueryClient) => {
    // Locked for the batch (`FOR UPDATE`): the plan reads each shade's protection, and an admin edit
    // saved between this read and the merge would otherwise be retired with the copy.
    const shades = await client.query<{
      shadeId: string;
      brandId: string;
      brand: string;
      name: string;
      nameKey: string;
      productCategory: string;
      authority: string;
      userShade: boolean;
      adminEdit: boolean;
      holders: string | number;
      aliases: string[] | null;
    }>(
      `SELECT s.shade_id::text AS "shadeId",
              s.brand_id::text AS "brandId",
              b.name_canonical AS brand,
              s.shade_name_canonical AS name,
              s.name_key AS "nameKey",
              s.product_category AS "productCategory",
              s.catalog_authority AS authority,
              (s.created_by_user_id IS NOT NULL OR s.review_status = 'approved') AS "userShade",
              (s.product_category_source = 'admin' OR s.finishes_source = 'admin' OR s.vendor_hex_source = 'manual_label') AS "adminEdit",
              (SELECT count(DISTINCT ui.user_id) FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id) AS holders,
              ARRAY(SELECT sa.alias FROM shade_alias sa WHERE sa.shade_id = s.shade_id ORDER BY sa.alias) AS aliases
       FROM shade s
       JOIN brand b ON b.brand_id = s.brand_id
       WHERE s.brand_id = ANY($1::bigint[])
         AND ${eligibleSql("s")}
         AND EXISTS (
           SELECT 1 FROM shade o
           WHERE o.brand_id = s.brand_id
             AND o.name_key = s.name_key
             AND o.shade_id <> s.shade_id
             AND ${eligibleSql("o")}
         )
       ORDER BY s.shade_id
       FOR UPDATE OF s`,
      [brandIds]
    );
    const rows: NameDuplicateShadeRow[] = shades.rows.map((row) => ({
      shadeId: Number(row.shadeId),
      brandId: Number(row.brandId),
      brand: row.brand,
      name: row.name,
      nameKey: row.nameKey,
      productCategory: row.productCategory,
      authority: row.authority === "retailer" ? "retailer" : "brand_store",
      userShade: row.userShade === true,
      adminEdit: row.adminEdit === true,
      holders: Number(row.holders),
      aliases: row.aliases ?? [],
    }));

    const plan = planNameDuplicateMerges(rows);
    report.duplicateGroups = plan.groups;
    const merges: PlannedNameDuplicateMerge[] = [];
    report.merges = merges;
    report.keptShades = [...plan.kept];
    report.skippedGroups = plan.skipped;

    const changed = new Set<number>();
    const users = new Set<number>();
    for (const merge of plan.merges) {
      // Checked per merge, after the earlier ones: a first copy's photo may have moved to the survivor.
      if (await nailPhotosOnBoth(client, merge.sourceShadeId, merge.targetShadeId)) {
        report.keptShades.push({
          brand: merge.brand,
          key: merge.key,
          shadeId: merge.sourceShadeId,
          name: merge.sourceName,
          targetShadeId: merge.targetShadeId,
          reason: "nail_photos_on_both",
        });
        continue;
      }
      merges.push(merge);
      const targetHadProductImage = (await productSwatchIds(client, merge.targetShadeId)).length > 0;
      const copyProductSwatchIds = targetHadProductImage ? await productSwatchIds(client, merge.sourceShadeId) : [];
      const outcome = await deps.merge(client as unknown as PoolClient, {
        sourceShadeId: merge.sourceShadeId,
        targetShadeId: merge.targetShadeId,
        adminUserId: options.adminUserId,
        sourceKind: "catalog",
        note: `${MERGE_NOTE}: ${merge.reason}`,
      });
      const productImagesDemoted = await keepSurvivorProductImage(client, copyProductSwatchIds, merge.targetShadeId);
      const evalSamplesMoved = await moveEvalSamples(client, merge.sourceShadeId, merge.targetShadeId);
      await client.query(
        `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
         VALUES ($1, NULL, 'shade.catalog_merge', $2::jsonb, $3)`,
        [
          options.adminUserId,
          JSON.stringify({
            sourceShadeId: merge.sourceShadeId,
            targetShadeId: merge.targetShadeId,
            sourceName: merge.sourceName,
            targetName: merge.targetName,
            nameKey: merge.key,
            reason: merge.reason,
            movedInventoryRows: outcome.movedInventoryRows,
            combinedInventoryRows: outcome.combinedInventoryRows,
            movedSourceProductRows: outcome.movedSourceProductRows,
            movedSkuRows: outcome.movedSkuRows,
            movedSwatchRows: outcome.movedSwatchRows,
            productImagesDemoted,
            evalSamplesMoved,
          }),
          MERGE_NOTE,
        ]
      );
      report.merged += 1;
      if (merge.reason === "brand_store_shade") report.mergedIntoBrandStoreShades += 1;
      report.inventoryRowsMoved += outcome.movedInventoryRows + outcome.combinedInventoryRows;
      report.listingsMoved += outcome.movedSourceProductRows;
      report.evalSamplesMoved += evalSamplesMoved;
      changed.add(merge.sourceShadeId);
      changed.add(merge.targetShadeId);
      for (const userId of outcome.affectedUserIds) users.add(userId);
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
