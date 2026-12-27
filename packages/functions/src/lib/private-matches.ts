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
  colorDistance,
  MEDIUM_CONFIDENCE_MAX_DISTANCE,
  resolveDisplayHexDetailed,
  savedLookKey,
  shadeNameKey,
  UNSEEN_DIFFERENCES_CODE,
  type CatalogMatchAnswerRequest,
  type CatalogMatchOffer,
  type PrivateMatchDifference,
  type SavedLookStep,
} from "swatchwatch-shared";
import { recomputeWearStats } from "./manicure";
import { parseIdText } from "./polish-request";
import { storeSkuKeys, storeSkusSql, vendorCodeKeys, vendorCodesDiffer } from "./same-name-candidates";
import {
  lockShades,
  mergeShadeInto,
  NailPhotosOnBothError,
  ShadeReviewError,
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
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
  hexAgreement: number | null;
}

export interface CatalogCandidate extends ShadeFacts {
  /** SKUs of the shade's brand-store listings: a match only, never a difference. */
  storeSkus: string[] | null;
  colorName: string | null;
  /** Someone who holds the private shade answered "No thanks" to this one. */
  holderDeclined: boolean;
}

export interface PrivateShadeRow extends ShadeFacts {
  createdByUserId: string | null;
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

/** The hex the app displays for a shade (vendor > detected > name), or null. */
function displayHexOf(shade: ShadeFacts): string | null {
  const { hex } = resolveDisplayHexDetailed({
    vendorHex: shade.vendorHex ?? undefined,
    detectedHex: shade.detectedHex ?? undefined,
    nameHex: shade.nameHex ?? undefined,
    hexAgreement: shade.hexAgreement,
  });
  return hex ?? null;
}

/** OKLAB distance between the colors of a pair, null when a side has none. */
function pairDistance(mine: ShadeFacts, listed: ShadeFacts): number | null {
  const [hex, targetHex] = [displayHexOf(mine), displayHexOf(listed)];
  const distance = hex && targetHex ? colorDistance(hex, targetHex) : Number.NaN;
  return Number.isFinite(distance) ? distance : null;
}

/** The colors of a pair for the report, their distance rounded; the rule compares the exact one. */
export function comparePairColors(mine: ShadeFacts, listed: ShadeFacts) {
  const distance = pairDistance(mine, listed);
  return {
    hex: displayHexOf(mine),
    targetHex: displayHexOf(listed),
    hexDistance: distance === null ? null : Math.round(distance * 10_000) / 10_000,
  };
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

  // The line past which the repo calls two colors noticeably different (as the name-duplicates job).
  const distance = pairDistance(row, target);
  if (distance !== null && distance > MEDIUM_CONFIDENCE_MAX_DISTANCE) differences.push("color_differs");

  if (target.holderDeclined) differences.push("holder_declined");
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
            src.vendor_hex AS "vendorHex",
            src.detected_hex AS "detectedHex",
            src.name_hex AS "nameHex",
            src.hex_agreement::float8 AS "hexAgreement",
            src.created_by_user_id::text AS "createdByUserId",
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
                  'hexAgreement', cat.hex_agreement,
                  'holderDeclined', EXISTS (
                    SELECT 1 FROM user_inventory_item ui
                    WHERE ui.shade_id = src.shade_id AND ui.catalog_offer_declined_shade_id = cat.shade_id
                  )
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

type PrivateMatchColors = ReturnType<typeof comparePairColors>;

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
  merges: (PrivateMatchColors & {
    shadeId: number;
    targetShadeId: number;
    brand: string;
    name: string;
    targetBrand: string;
    targetName: string;
  })[];
  /** The colors are null when several shades match: there is no one pair to compare. */
  skipped: (PrivateMatchColors & {
    shadeId: number;
    brand: string;
    name: string;
    reasons: PrivateMatchSkipReason[];
    candidateShadeIds: number[];
  })[];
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

/**
 * How a private shade is merged into its exact match, by the job and from the queue. One name key:
 * every lookup finds the shade under the user's spelling, so it adds no alias to the catalog. A
 * wishlist row never adds a bottle to an owned one.
 */
const EXACT_PAIR_MERGE = { keepNameAsAlias: false, inventoryQuantity: "same_status" } as const;

async function auditMerge(
  client: Queryable,
  merge: {
    adminUserId: number;
    outcome: MergeShadeOutcome;
    sourceName: string | null;
    targetName: string | null;
    reason: "private_shade" | "review_queue";
    note: string | null;
    /** What spoke against it and was merged anyway. */
    differences?: readonly PrivateMatchDifference[];
  }
): Promise<void> {
  const { outcome } = merge;
  await client.query(
    `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
     VALUES ($1, NULL, 'shade.catalog_merge', $2::jsonb, $3)`,
    [
      merge.adminUserId,
      JSON.stringify({
        sourceShadeId: outcome.sourceShadeId,
        targetShadeId: outcome.targetShadeId,
        sourceName: merge.sourceName,
        targetName: merge.targetName,
        reason: merge.reason,
        inventoryRowsMoved: outcome.movedInventoryRows,
        inventoryRowsCombined: outcome.combinedInventoryRows,
        ...(merge.differences?.length ? { differences: merge.differences } : {}),
      }),
      merge.note,
    ]
  );
}

/**
 * An admin's merge from the review queue, in the caller's transaction. What speaks against it is
 * looked at again, on the locked shades: the queue on the admin's screen can be older than the
 * polish. Anything the request does not name as seen is refused (409 `unseen_differences`, with all of
 * it), and nothing moves. For a target that is not the exact match only a holder's "No thanks" is
 * looked for: that merge is always the admin's own comparison. A merge into the exact match follows the batch job's rules
 * (`EXACT_PAIR_MERGE`); one into any other shade adds the counts and keeps the submitted name as an
 * alias, which is then another spelling.
 */
export async function mergeReviewedShade(
  client: PoolClient,
  options: {
    shadeId: number;
    targetShadeId: number;
    adminUserId: number;
    note: string | null;
    keepNameAsAlias?: boolean;
    acknowledged: readonly PrivateMatchDifference[];
  }
): Promise<MergeShadeOutcome> {
  const { shadeId, targetShadeId, adminUserId, note } = options;
  const locked = await lockShades(client, [shadeId, targetShadeId]);
  const declined = await client.query(
    `SELECT 1 FROM user_inventory_item WHERE shade_id = $1 AND catalog_offer_declined_shade_id = $2 LIMIT 1`,
    [shadeId, targetShadeId]
  );
  const [row] = await loadPrivateShades(client, [shadeId]);
  const match = row ? matchPrivateShade(row) : null;
  const exact = match?.outcome === "exact" && Number(match.target.shadeId) === targetShadeId;
  const differences: PrivateMatchDifference[] = exact ? match.differences : declined.rows.length > 0 ? ["holder_declined"] : [];
  if (differences.some((difference) => !options.acknowledged.includes(difference))) {
    throw new ShadeReviewError(409, "Something speaks against this merge that you have not seen yet. Nothing was merged.", {
      code: UNSEEN_DIFFERENCES_CODE,
      differences,
    });
  }
  const outcome = await mergeShadeInto(client, {
    sourceShadeId: shadeId,
    targetShadeId,
    adminUserId,
    note,
    ...(exact ? EXACT_PAIR_MERGE : {}),
    ...(options.keepNameAsAlias === undefined ? {} : { keepNameAsAlias: options.keepNameAsAlias }),
  });
  await auditMerge(client, {
    adminUserId,
    outcome,
    sourceName: locked.get(shadeId)?.name ?? null,
    targetName: locked.get(targetShadeId)?.name ?? null,
    reason: "review_queue",
    note,
    differences,
  });
  return outcome;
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
 * exact for the batch; a run is several batches, and what an earlier one would have changed (two
 * private copies of one polish, one user holding both) is not there for a later one. Keyset-paginated over the private shade's id; idempotent (a merged shade is no longer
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

  const page = await db.query<{ shadeId: string; candidateShadeIds: string[] }>(
    `SELECT src.shade_id::text AS "shadeId",
            ARRAY(SELECT cat.shade_id::text FROM shade cat WHERE ${catalogCandidateSql("src", "cat")}) AS "candidateShadeIds"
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
    // Both sides of every pair at once, so the locks are taken in ascending id as everywhere else.
    const lockedIds = new Set([...shadeIds, ...page.rows.flatMap((row) => row.candidateShadeIds.map(Number))]);
    const locked = await lockShades(client, [...lockedIds]);
    const pending = shadeIds.filter((id) => locked.get(id)?.reviewStatus === null);
    let rows = await loadPrivateShades(client, pending);
    // A catalog shade that turned up since the page was read is locked too, and everything read again:
    // only pairs of locked shades are judged.
    for (;;) {
      const fresh = rows.flatMap((row) => row.candidates.map((candidate) => Number(candidate.shadeId))).filter((id) => !lockedIds.has(id));
      if (fresh.length === 0) break;
      await lockShades(client, [...new Set(fresh)]);
      for (const id of fresh) lockedIds.add(id);
      rows = await loadPrivateShades(client, pending);
    }
    for (const row of rows) {
      const shadeId = Number(row.shadeId);
      const match = matchPrivateShade(row);
      const colors = match.outcome === "exact" ? comparePairColors(row, match.target) : { hex: null, targetHex: null, hexDistance: null };
      const skip = (reasons: PrivateMatchSkipReason[], candidateShadeIds: number[]) =>
        report.skipped.push({ shadeId, brand: row.brand, name: row.name, reasons, candidateShadeIds, ...colors });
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
          ...EXACT_PAIR_MERGE,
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
        ...colors,
      };
      await auditMerge(client, {
        adminUserId: options.adminUserId,
        outcome,
        sourceName: row.name,
        targetName: match.target.name,
        reason: "private_shade",
        note: MERGE_NOTE,
      });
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
const MATCH_CHANGED = () =>
  new CatalogMatchError(409, "The catalog has changed since. Open this polish again to see what it offers now.", "match_changed");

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
  return {
    shadeId: target.shadeId,
    brand: target.brand,
    name: target.name,
    finishes: finishesOf(target),
    collection: target.collection || null,
    colorName: target.colorName || null,
    displayHex: displayHexOf(target),
  };
}

/**
 * What to offer `userId` on the page of `shadeId`, or null. Null too when the shade is not on their
 * list, so the answer never tells anyone about another user's private polish; when they declined this
 * very shade before (another match is asked about again); and when they already have the catalog's polish, since two rows cannot become one here.
 */
export async function loadCatalogOffer(client: Queryable, userId: number, shadeId: number): Promise<CatalogMatchOffer | null> {
  const own = await client.query<{ declinedShadeId: string | null }>(
    `SELECT ui.catalog_offer_declined_shade_id::text AS "declinedShadeId"
     FROM user_inventory_item ui
     JOIN shade s ON s.shade_id = ui.shade_id
     WHERE ui.user_id = $1
       AND ui.shade_id = $2
       AND ${privateShadeSql("s")}`,
    [userId, shadeId]
  );
  if (own.rows.length === 0) return null;
  const [row] = await loadPrivateShades(client, [shadeId]);
  const match = row ? matchPrivateShade(row) : null;
  if (match?.outcome !== "exact" || match.target.shadeId === own.rows[0].declinedShadeId) return null;
  const held = await client.query(`SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [
    userId,
    match.target.shadeId,
  ]);
  return held.rows.length > 0 ? null : toOffer(match.target);
}

/** Remembers the "No thanks" on the user's own row, with the shade it was about. */
export async function declineCatalogOffer(
  client: Queryable,
  { userId, shadeId, catalogShadeId }: { userId: number; shadeId: number; catalogShadeId: number }
): Promise<void> {
  const own = await client.query(
    `SELECT 1
     FROM user_inventory_item ui
     JOIN shade s ON s.shade_id = ui.shade_id
     WHERE ui.user_id = $1 AND ui.shade_id = $2 AND s.status = 'user_submitted'`,
    [userId, shadeId]
  );
  if (own.rows.length === 0) throw NOT_YOURS();
  const declined = await client.query(
    `UPDATE user_inventory_item ui
     SET catalog_offer_declined_at = now(), catalog_offer_declined_shade_id = $3
     FROM shade s
     WHERE ui.user_id = $1
       AND ui.shade_id = $2
       AND s.shade_id = ui.shade_id
       AND s.status = 'user_submitted'
       -- Only a public shade can have been offered; any other id is not remembered.
       AND EXISTS (SELECT 1 FROM shade offered WHERE offered.shade_id = $3 AND offered.status = 'active')
     RETURNING ui.inventory_item_id`,
    [userId, shadeId, catalogShadeId]
  );
  if (declined.rows.length === 0) throw MATCH_CHANGED();
}

/**
 * The user's saved looks name the catalog's shade instead of their private one, so "Wear" and the
 * polish links still find it. A look's key is made of its shade ids (`savedLookKey`), so it changes
 * too; the row stays, and with it a share link. When the user already has a saved look of the new
 * combination the two are one look: the one without a live share link goes, and if both have one the
 * old look is left as it was.
 */
async function moveSavedLooks(client: Queryable, userId: number, shadeId: number, target: CatalogCandidate): Promise<void> {
  const looks = await client.query<{ id: string; key: string; templateId: string; steps: SavedLookStep[]; shared: boolean }>(
    `SELECT ul.user_look_id::text AS id,
            ul.look_key AS key,
            ul.template_id AS "templateId",
            ul.steps,
            EXISTS (
              SELECT 1 FROM look_share ls
              WHERE ls.user_look_id = ul.user_look_id AND ls.user_id = $1 AND ls.revoked_at IS NULL
            ) AS shared
     FROM user_look ul
     WHERE ul.user_id = $1
     ORDER BY ul.user_look_id`,
    [userId]
  );
  const byKey = new Map(looks.rows.map((look) => [look.key, look]));
  for (const look of looks.rows) {
    if (!look.steps.some((step) => step.shadeId === String(shadeId))) continue;
    const steps = look.steps.map((step) =>
      step.shadeId === String(shadeId) ? { ...step, shadeId: target.shadeId, brand: target.brand, name: target.name } : step
    );
    const key = savedLookKey(look.templateId, steps);
    const same = byKey.get(key);
    if (same?.shared && look.shared) continue;
    if (same) {
      await client.query(`DELETE FROM user_look WHERE user_id = $1 AND user_look_id = $2`, [userId, same.shared ? look.id : same.id]);
      if (same.shared) continue;
    }
    await client.query(`UPDATE user_look SET look_key = $3, steps = $4::jsonb WHERE user_id = $1 AND user_look_id = $2`, [
      userId,
      look.id,
      key,
      JSON.stringify(steps),
    ]);
    byKey.delete(look.key);
    byKey.set(key, look);
  }
}

/**
 * Puts one user's polish on the catalog's shade: their inventory row (with everything on it, the
 * nail photo included: it hangs on the row), their mani log entries, wear history, learned barcodes
 * and saved looks. Must run inside a transaction. Unlike `mergeShadeInto` nothing of any other holder
 * moves, and nothing is written to the catalog shade.
 *
 * The private shade is retired only when nobody has anything on it any more: `review_status =
 * 'merged'` with `merged_into_shade_id`, `status` still `user_submitted`, as after an admin merge.
 * Every visibility check, search, bottle match and ingestion lookup already leaves such a row out,
 * and adding the same name again resolves to the catalog shade. Otherwise it stays as it is for the
 * review queue. One an admin rejected stays rejected, with the admin's record.
 *
 * An accept sent again (the answer was lost, or two at once) finds the polish moved already and
 * succeeds without doing anything.
 */
export async function moveToCatalogShade(
  client: PoolClient,
  { userId, shadeId, catalogShadeId }: { userId: number; shadeId: number; catalogShadeId: number }
): Promise<{ retired: boolean }> {
  const holds = async (id: number) =>
    (await client.query(`SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [userId, id])).rows.length > 0;
  /** True when the private row is there to move; false when an earlier accept (or a merge) moved it. */
  const stillPrivate = async () => {
    if (await holds(shadeId)) return true;
    if (await holds(catalogShadeId)) return false;
    throw NOT_YOURS();
  };
  // Before any lock: nobody can hold up a shade that is not on their own list.
  if (!(await stillPrivate())) return { retired: false };

  // One change of a user's looks at a time, as `POST /api/looks` does it. Then shades before
  // inventory rows, as `mergeShadeInto` locks them.
  await client.query(`SELECT 1 FROM app_user WHERE user_id = $1 FOR NO KEY UPDATE`, [userId]);
  await lockShades(client, [shadeId, catalogShadeId]);
  // Another accept can have committed while this one waited.
  if (!(await stillPrivate())) return { retired: false };
  const [row] = await loadPrivateShades(client, [shadeId]);
  const match = row ? matchPrivateShade(row) : null;
  if (match?.outcome !== "exact" || Number(match.target.shadeId) !== catalogShadeId) {
    throw MATCH_CHANGED();
  }
  if (await holds(catalogShadeId)) {
    throw new CatalogMatchError(
      409,
      "You already have the catalog’s polish on your list. Remove one of the two first.",
      "already_have_catalog_polish"
    );
  }

  const params = [userId, shadeId, catalogShadeId];
  const moved = await client.query(
    `UPDATE user_inventory_item
     SET shade_id = $3, catalog_offer_declined_at = NULL, catalog_offer_declined_shade_id = NULL, updated_at = now()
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
  await moveSavedLooks(client, userId, shadeId, match.target);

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
       AND s.review_status IS DISTINCT FROM 'rejected'
       AND NOT EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id)
       AND NOT EXISTS (SELECT 1 FROM manicure_polish mp WHERE mp.shade_id = s.shade_id)
       AND NOT EXISTS (SELECT 1 FROM user_shade_barcode ub WHERE ub.shade_id = s.shade_id)`,
    [shadeId, catalogShadeId]
  );
  return { retired: (retired.rowCount ?? 0) > 0 };
}
