/**
 * Private shades the catalog has now (#1008, #536). A bottle missing from the catalog becomes the
 * user's private `user_submitted` shade; when a later ingest brings the same polish in, nothing
 * linked the two.
 *
 * **The rule** (one for all three uses): a private, unmerged shade matches the catalog when exactly
 * one active, unmerged, non-accessory shade has the same `name_key` under the same brand
 * (`catalogCandidateSql`). `matchPrivateShade` says what still speaks against the pair being one
 * polish (`differences`). Three callers read it:
 * - the admin review queue: exact matches first, with a one-tap merge (`EXACT_MATCH_ORDER_SQL`);
 * - the batch job (`runPrivateMatchBatch`): merges only pairs with no difference;
 * - the offer on the polish page (`loadCatalogOffer`, `moveToCatalogShade`): the user decides, and
 *   only their own rows move.
 *
 * None of them writes the catalog shade (#224): `mergeShadeInto` moves references (the queue's merge
 * may add the submitted spelling as an alias); `moveToCatalogShade` touches nothing shared but the
 * retired row.
 */
import type { PoolClient } from "pg";
import {
  resolveDisplayHexDetailed,
  shadeNameKey,
  type CatalogMatchAnswerRequest,
  type CatalogMatchOffer,
  type PrivateMatchDifference,
} from "swatchwatch-shared";
import { recomputeWearStats } from "./manicure";
import { parseIdText } from "./polish-request";
import { storeSkuKeys, storeSkusSql, vendorCodeKeys, vendorCodesDiffer } from "./same-name-candidates";
import {
  lockShades,
  mergeShadeInto,
  NailPhotosOnBothError,
  type MergeShadeOptions,
  type MergeShadeOutcome,
} from "./shade-review";

// ---------------------------------------------------------------------------
// The matching rule
// ---------------------------------------------------------------------------

/** SQL predicate: shade `src` is somebody's private polish that nothing has replaced. */
export function privateShadeSql(src: string): string {
  return `${src}.status = 'user_submitted' AND ${src}.merged_into_shade_id IS NULL`;
}

/**
 * SQL predicate: `cat` is a catalog shade with the brand and the name of the private shade `src`.
 * Brands are the same row, one name in any case, or a brand that has the typed name as an alias, as
 * ingestion finds a brand: a private polish typed before the catalog had "OPI" can sit on its own "opi".
 */
export function catalogCandidateSql(src: string, cat: string): string {
  return `${cat}.name_key = ${src}.name_key
        AND ${cat}.name_key <> ''
        AND ${cat}.status = 'active'
        AND ${cat}.merged_into_shade_id IS NULL
        AND ${cat}.product_category <> 'accessory'
        AND ${cat}.brand_id IN (
          SELECT same_brand.brand_id
          FROM brand typed_brand
          JOIN brand same_brand
            ON same_brand.brand_id = typed_brand.brand_id
            OR lower(same_brand.name_canonical) = lower(typed_brand.name_canonical)
            OR EXISTS (
              SELECT 1 FROM brand_alias typed_alias
              WHERE typed_alias.brand_id = same_brand.brand_id
                AND lower(typed_alias.alias) = lower(typed_brand.name_canonical)
            )
          WHERE typed_brand.brand_id = ${src}.brand_id
        )`;
}

/** `ORDER BY` term over the review queue's `s`: submissions with an exact match first. */
export const EXACT_MATCH_ORDER_SQL = `((SELECT count(*) FROM shade cat WHERE ${catalogCandidateSql("s", "cat")}) = 1) DESC`;

interface ShadeFacts {
  shadeId: string;
  brand: string;
  name: string;
  finishes: string[] | null;
  /** Legacy single finish, read when `finishes` is empty. */
  finish: string | null;
  collection: string | null;
  aliases: string[] | null;
}

export interface CatalogCandidate extends ShadeFacts {
  /** SKUs of the shade's brand-store listings: a match only, never a difference. */
  storeSkus: string[] | null;
  colorName: string | null;
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  hexAgreement: number | null;
}

export interface PrivateShadeRow extends ShadeFacts {
  createdByUserId: string | null;
  /** Someone who holds it answered "No thanks" to the catalog's polish. */
  holderDeclined: boolean;
  /** Every shade `catalogCandidateSql` finds, lowest id first. */
  candidates: CatalogCandidate[];
}

export type PrivateShadeMatch =
  | { outcome: "none" }
  | { outcome: "several"; candidateShadeIds: number[] }
  | { outcome: "exact"; target: CatalogCandidate; differences: PrivateMatchDifference[] };

function finishesOf(shade: ShadeFacts): string[] {
  const finishes = shade.finishes?.length ? shade.finishes : shade.finish ? [shade.finish] : [];
  return finishes.map((finish) => finish.trim().toLowerCase()).filter(Boolean);
}

/** The matching rule applied to a row of `loadPrivateShades`. Pure. */
export function matchPrivateShade(row: PrivateShadeRow): PrivateShadeMatch {
  if (row.candidates.length === 0) return { outcome: "none" };
  if (row.candidates.length > 1) {
    return { outcome: "several", candidateShadeIds: row.candidates.map((candidate) => Number(candidate.shadeId)) };
  }
  const [target] = row.candidates;
  const differences: PrivateMatchDifference[] = [];

  const typed = finishesOf(row);
  const listed = finishesOf(target);
  if (typed.length > 0 && listed.length > 0 && !typed.some((finish) => listed.includes(finish))) {
    differences.push("finish");
  }

  const collections = [row.collection, target.collection].map((name) => shadeNameKey(name ?? ""));
  if (collections[0] && collections[1] && collections[0] !== collections[1]) differences.push("collection");

  const nameKey = shadeNameKey(row.name);
  const codes = vendorCodeKeys(row.aliases ?? [], nameKey);
  const storeSkus = storeSkuKeys(target.storeSkus, nameKey);
  if (
    vendorCodesDiffer(codes, vendorCodeKeys(target.aliases ?? [], nameKey, codes)) &&
    ![...codes].some((code) => storeSkus.has(code))
  ) {
    differences.push("vendor_code");
  }

  if (row.holderDeclined) differences.push("holder_declined");
  return { outcome: "exact", target, differences };
}

interface Queryable {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query<R extends Record<string, any> = any>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

/** The private shades among `shadeIds` with their catalog candidates, lowest id first. */
export async function loadPrivateShades(
  client: Queryable,
  shadeIds: ReadonlyArray<number | string>
): Promise<PrivateShadeRow[]> {
  if (shadeIds.length === 0) return [];
  const result = await client.query<PrivateShadeRow>(
    `SELECT src.shade_id::text AS "shadeId",
            src_brand.name_canonical AS brand,
            src.shade_name_canonical AS name,
            src.finishes,
            src.finish,
            src.collection,
            ARRAY(SELECT sa.alias FROM shade_alias sa WHERE sa.shade_id = src.shade_id) AS aliases,
            src.created_by_user_id::text AS "createdByUserId",
            EXISTS (
              SELECT 1 FROM user_inventory_item ui
              WHERE ui.shade_id = src.shade_id AND ui.catalog_offer_declined_at IS NOT NULL
            ) AS "holderDeclined",
            COALESCE((
              SELECT jsonb_agg(
                jsonb_build_object(
                  'shadeId', cat.shade_id::text,
                  'brand', cat_brand.name_canonical,
                  'name', cat.shade_name_canonical,
                  'finishes', cat.finishes,
                  'finish', cat.finish,
                  'collection', cat.collection,
                  'aliases', ARRAY(SELECT sa.alias FROM shade_alias sa WHERE sa.shade_id = cat.shade_id),
                  'storeSkus', ${storeSkusSql("cat.shade_id")},
                  'colorName', cat.color_name,
                  'vendorHex', cat.vendor_hex,
                  'detectedHex', cat.detected_hex,
                  'nameHex', cat.name_hex,
                  'hexAgreement', cat.hex_agreement
                ) ORDER BY cat.shade_id
              )
              FROM shade cat
              JOIN brand cat_brand ON cat_brand.brand_id = cat.brand_id
              WHERE ${catalogCandidateSql("src", "cat")}
            ), '[]'::jsonb) AS candidates
     FROM shade src
     JOIN brand src_brand ON src_brand.brand_id = src.brand_id
     WHERE src.shade_id = ANY($1::bigint[])
       AND ${privateShadeSql("src")}
     ORDER BY src.shade_id`,
    [shadeIds]
  );
  return result.rows;
}

// ---------------------------------------------------------------------------
// The batch job
// ---------------------------------------------------------------------------

const DEFAULT_BATCH_SIZE = 50;
const MAX_BATCH_SIZE = 200;
const REQUEST_FIELDS: ReadonlySet<string> = new Set(["afterShadeId", "limit", "dryRun"]);
const MERGE_NOTE = "The catalog has this polish now (#536)";

export interface PrivateMatchBatchOptions {
  afterShadeId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
}

export type PrivateMatchSkipReason = PrivateMatchDifference | "several_matches" | "nail_photos_on_both";

export interface PrivateMatchBatchReport {
  dryRun: boolean;
  /** Pending private shades with at least one catalog shade of the same brand and name. */
  scanned: number;
  /** Private shades merged into the catalog's polish; a dry run counts what Apply would do. */
  merged: number;
  inventoryRowsMoved: number;
  /** Rows folded into the row the user already had for the catalog's polish. */
  inventoryRowsCombined: number;
  merges: { shadeId: number; targetShadeId: number; brand: string; name: string; targetBrand: string; targetName: string }[];
  skipped: { shadeId: number; brand: string; name: string; reasons: PrivateMatchSkipReason[]; candidateShadeIds: number[] }[];
  /** Pass as `afterShadeId` for the next batch; null when the scan is finished. */
  nextAfterShadeId: number | null;
}

export interface PrivateMatchDb extends Queryable {
  transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T>;
}

export function parsePrivateMatchBatchBody(raw: unknown): Omit<PrivateMatchBatchOptions, "adminUserId"> | string {
  if (raw !== undefined && raw !== null && (typeof raw !== "object" || Array.isArray(raw))) {
    return "Request body must be a JSON object";
  }
  const body = (raw ?? {}) as Record<string, unknown>;
  // A mistyped `dryRun` must not pass for the default.
  const unknown = Object.keys(body).filter((key) => !REQUEST_FIELDS.has(key));
  if (unknown.length > 0) return `Unknown field ${unknown.join(", ")}: use ${[...REQUEST_FIELDS].join(", ")}`;
  const { afterShadeId = 0, limit = DEFAULT_BATCH_SIZE, dryRun = true } = body;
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
    super("Private-match dry run (rolled back)");
  }
}

/**
 * One batch: merges each pending private shade into its exact catalog match when nothing speaks
 * against it, and lists the rest with the reason. Rejected submissions are left alone: an admin has
 * decided about those. A dry run executes the same statements and rolls them back, so its report is
 * exact. Keyset-paginated over the private shade's id; idempotent (a merged shade is no longer
 * pending).
 */
export async function runPrivateMatchBatch(
  db: PrivateMatchDb,
  options: PrivateMatchBatchOptions,
  deps: { merge: (client: PoolClient, options: MergeShadeOptions) => Promise<MergeShadeOutcome> } = { merge: mergeShadeInto }
): Promise<PrivateMatchBatchReport & { changedShadeIds: number[]; affectedUserIds: number[] }> {
  const report: PrivateMatchBatchReport = {
    dryRun: options.dryRun,
    scanned: 0,
    merged: 0,
    inventoryRowsMoved: 0,
    inventoryRowsCombined: 0,
    merges: [],
    skipped: [],
    nextAfterShadeId: null,
  };
  const changedShadeIds = new Set<number>();
  const affectedUserIds = new Set<number>();

  const page = await db.query<{ shadeId: string }>(
    `SELECT src.shade_id::text AS "shadeId"
     FROM shade src
     WHERE src.shade_id > $1
       AND ${privateShadeSql("src")}
       AND src.review_status IS NULL
       AND EXISTS (SELECT 1 FROM shade cat WHERE ${catalogCandidateSql("src", "cat")})
     ORDER BY src.shade_id
     LIMIT $2`,
    [options.afterShadeId, options.limit]
  );
  const shadeIds = page.rows.map((row) => Number(row.shadeId));
  report.scanned = shadeIds.length;
  report.nextAfterShadeId = shadeIds.length === options.limit ? shadeIds[shadeIds.length - 1] : null;
  if (shadeIds.length === 0) return { ...report, changedShadeIds: [], affectedUserIds: [] };

  const apply = async (client: PoolClient) => {
    // Locked before they are judged: an edit or review saved in between would be merged away unseen.
    const locked = await lockShades(client, shadeIds);
    const pending = shadeIds.filter((id) => locked.get(id)?.reviewStatus === null);
    for (const row of await loadPrivateShades(client, pending)) {
      const shadeId = Number(row.shadeId);
      const skip = (reasons: PrivateMatchSkipReason[], candidateShadeIds: number[]) =>
        report.skipped.push({ shadeId, brand: row.brand, name: row.name, reasons, candidateShadeIds });
      const match = matchPrivateShade(row);
      if (match.outcome === "none") continue;
      if (match.outcome === "several") {
        skip(["several_matches"], match.candidateShadeIds);
        continue;
      }
      const targetShadeId = Number(match.target.shadeId);
      if (match.differences.length > 0) {
        skip(match.differences, [targetShadeId]);
        continue;
      }
      let outcome: MergeShadeOutcome;
      try {
        outcome = await deps.merge(client, {
          sourceShadeId: shadeId,
          targetShadeId,
          adminUserId: options.adminUserId,
          note: MERGE_NOTE,
          // One name key: every lookup finds the shade under the user's spelling without an alias.
          keepNameAsAlias: false,
          // A wishlist row never adds a bottle to an owned one.
          inventoryQuantity: "same_status",
        });
      } catch (error) {
        // Refused before anything was changed.
        if (!(error instanceof NailPhotosOnBothError)) throw error;
        skip(["nail_photos_on_both"], [targetShadeId]);
        continue;
      }
      const merge = {
        shadeId,
        targetShadeId,
        brand: row.brand,
        name: row.name,
        targetBrand: match.target.brand,
        targetName: match.target.name,
      };
      await client.query(
        `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
         VALUES ($1, NULL, 'shade.catalog_merge', $2::jsonb, $3)`,
        [
          options.adminUserId,
          JSON.stringify({
            sourceShadeId: shadeId,
            targetShadeId,
            sourceName: row.name,
            targetName: match.target.name,
            reason: "private_shade",
            inventoryRowsMoved: outcome.movedInventoryRows,
            inventoryRowsCombined: outcome.combinedInventoryRows,
          }),
          MERGE_NOTE,
        ]
      );
      report.merges.push(merge);
      report.merged += 1;
      report.inventoryRowsMoved += outcome.movedInventoryRows;
      report.inventoryRowsCombined += outcome.combinedInventoryRows;
      changedShadeIds.add(shadeId).add(targetShadeId);
      for (const userId of outcome.affectedUserIds) affectedUserIds.add(userId);
      if (row.createdByUserId !== null) affectedUserIds.add(Number(row.createdByUserId));
    }
    if (options.dryRun) throw new DryRunRollback();
  };

  try {
    await db.transaction(apply);
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
    changedShadeIds.clear();
    affectedUserIds.clear();
  }
  return { ...report, changedShadeIds: [...changedShadeIds], affectedUserIds: [...affectedUserIds] };
}

// ---------------------------------------------------------------------------
// The offer on the polish page
// ---------------------------------------------------------------------------

/** Answered to the user as it is: `message` is plain words, `code` is for the client. */
export class CatalogMatchError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409,
    message: string,
    public readonly code: string
  ) {
    super(message);
    this.name = "CatalogMatchError";
  }
}

const NOT_YOURS = () => new CatalogMatchError(404, "Polish not found", "not_found");

export function parseCatalogMatchAnswer(body: Record<string, unknown>): {
  answer: CatalogMatchAnswerRequest["answer"];
  catalogShadeId: number;
} {
  if (body.answer !== "accept" && body.answer !== "decline") {
    throw new CatalogMatchError(400, 'answer must be "accept" or "decline"', "invalid_request");
  }
  const catalogShadeId = typeof body.catalogShadeId === "string" ? parseIdText(body.catalogShadeId) : null;
  if (catalogShadeId === null) {
    throw new CatalogMatchError(400, "catalogShadeId must be a shade id", "invalid_request");
  }
  return { answer: body.answer, catalogShadeId };
}

function toOffer(target: CatalogCandidate): CatalogMatchOffer {
  const { hex } = resolveDisplayHexDetailed({
    vendorHex: target.vendorHex ?? undefined,
    detectedHex: target.detectedHex ?? undefined,
    nameHex: target.nameHex ?? undefined,
    hexAgreement: target.hexAgreement,
  });
  return {
    shadeId: target.shadeId,
    brand: target.brand,
    name: target.name,
    finishes: finishesOf(target),
    collection: target.collection || null,
    colorName: target.colorName || null,
    displayHex: hex ?? null,
  };
}

/**
 * What to offer `userId` on the page of `shadeId`, or null. Null too when the shade is not on their
 * list, so the answer never tells anyone about another user's private polish; when they declined
 * before; and when they already have the catalog's polish, since two rows cannot become one here.
 */
export async function loadCatalogOffer(client: Queryable, userId: number, shadeId: number): Promise<CatalogMatchOffer | null> {
  const own = await client.query(
    `SELECT 1
     FROM user_inventory_item ui
     JOIN shade s ON s.shade_id = ui.shade_id
     WHERE ui.user_id = $1
       AND ui.shade_id = $2
       AND ui.catalog_offer_declined_at IS NULL
       AND ${privateShadeSql("s")}`,
    [userId, shadeId]
  );
  if (own.rows.length === 0) return null;
  const [row] = await loadPrivateShades(client, [shadeId]);
  const match = row ? matchPrivateShade(row) : null;
  if (match?.outcome !== "exact") return null;
  const held = await client.query(`SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [
    userId,
    match.target.shadeId,
  ]);
  return held.rows.length > 0 ? null : toOffer(match.target);
}

/** Remembers the "No thanks" on the user's own row. */
export async function declineCatalogOffer(client: Queryable, userId: number, shadeId: number): Promise<void> {
  const declined = await client.query(
    `UPDATE user_inventory_item ui
     SET catalog_offer_declined_at = now()
     FROM shade s
     WHERE ui.user_id = $1
       AND ui.shade_id = $2
       AND s.shade_id = ui.shade_id
       AND s.status = 'user_submitted'
     RETURNING ui.inventory_item_id`,
    [userId, shadeId]
  );
  if (declined.rows.length === 0) throw NOT_YOURS();
}

/**
 * Puts one user's polish on the catalog's shade: their inventory row (with everything on it, the
 * nail photo included: it hangs on the row), their mani log entries, wear history and learned
 * barcodes. Must run inside a transaction. Unlike `mergeShadeInto` nothing of any other holder
 * moves, and nothing is written to the catalog shade.
 *
 * The private shade is retired only when nobody has anything on it any more: `review_status =
 * 'merged'` with `merged_into_shade_id`, `status` still `user_submitted`, as after an admin merge.
 * Every visibility check, search, bottle match and ingestion lookup already leaves such a row out,
 * and adding the same name again resolves to the catalog shade. Otherwise it stays as it is for the
 * review queue.
 */
export async function moveToCatalogShade(
  client: PoolClient,
  { userId, shadeId, catalogShadeId }: { userId: number; shadeId: number; catalogShadeId: number }
): Promise<{ retired: boolean }> {
  // Before any lock: nobody can hold up a shade that is not on their own list.
  const own = `SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`;
  if ((await client.query(own, [userId, shadeId])).rows.length === 0) throw NOT_YOURS();

  // Shades before inventory rows, as `mergeShadeInto` locks them.
  await lockShades(client, [shadeId, catalogShadeId]);
  const [row] = await loadPrivateShades(client, [shadeId]);
  const match = row ? matchPrivateShade(row) : null;
  if (match?.outcome !== "exact" || Number(match.target.shadeId) !== catalogShadeId) {
    throw new CatalogMatchError(409, "The catalog has changed since. Open this polish again to see what it offers now.", "match_changed");
  }
  if ((await client.query(own, [userId, catalogShadeId])).rows.length > 0) {
    throw new CatalogMatchError(
      409,
      "You already have the catalog’s polish on your list. Remove one of the two first.",
      "already_have_catalog_polish"
    );
  }

  const params = [userId, shadeId, catalogShadeId];
  const moved = await client.query(
    `UPDATE user_inventory_item
     SET shade_id = $3, catalog_offer_declined_at = NULL, updated_at = now()
     WHERE user_id = $1 AND shade_id = $2`,
    params
  );
  if (!moved.rowCount) throw NOT_YOURS();

  // A mani that lists both in one role keeps the catalog's (uq_manicure_polish_shade_role).
  await client.query(
    `DELETE FROM manicure_polish AS s
     USING manicure_polish AS t, manicure AS m
     WHERE m.user_id = $1
       AND s.manicure_id = m.manicure_id
       AND s.shade_id = $2
       AND t.manicure_id = s.manicure_id
       AND t.shade_id = $3
       AND t.role = s.role`,
    params
  );
  await client.query(
    `UPDATE manicure_polish AS mp
     SET shade_id = $3
     FROM manicure AS m
     WHERE m.user_id = $1
       AND mp.manicure_id = m.manicure_id
       AND mp.shade_id = $2`,
    params
  );
  await client.query(
    `DELETE FROM inventory_event AS s
     USING inventory_event AS t
     WHERE s.user_id = $1
       AND s.shade_id = $2
       AND s.event_type = 'used'
       AND t.user_id = s.user_id
       AND t.shade_id = $3
       AND t.event_type = 'used'
       AND t.manicure_id = s.manicure_id`,
    params
  );
  await client.query(`UPDATE inventory_event SET shade_id = $3 WHERE user_id = $1 AND shade_id = $2`, params);
  await client.query(`UPDATE user_shade_barcode SET shade_id = $3 WHERE user_id = $1 AND shade_id = $2`, params);
  await recomputeWearStats(client, userId, [catalogShadeId]);

  const retired = await client.query(
    `UPDATE shade s
     SET review_status = 'merged',
         merged_into_shade_id = $2,
         reviewed_by_user_id = NULL,
         reviewed_at = now(),
         review_note = 'Its last holder took the catalog''s polish',
         updated_at = now()
     WHERE s.shade_id = $1
       AND ${privateShadeSql("s")}
       AND NOT EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id)
       AND NOT EXISTS (SELECT 1 FROM manicure_polish mp WHERE mp.shade_id = s.shade_id)
       AND NOT EXISTS (SELECT 1 FROM user_shade_barcode ub WHERE ub.shade_id = s.shade_id)`,
    [shadeId, catalogShadeId]
  );
  return { retired: (retired.rowCount ?? 0) > 0 };
}
