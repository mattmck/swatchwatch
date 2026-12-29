/**
 * Admin Barcodes tab (#1023): what is shared, what users learned, and the corrections.
 *
 * - **Shared** = a `barcode` row in service (`retired_at IS NULL`); **learned** = a
 *   `user_shade_barcode` row, one user's own data. Learned codes leave this module as counts only,
 *   and a private (`user_submitted`) polish without its name, which would point at its one owner.
 * - A correction keeps the `barcode` row, so its UNIQUE `gtin` stops every later feed run from
 *   writing the old mapping back (`upsertShadeBarcodes`).
 * - Nothing here writes `user_shade_barcode`, `user_inventory_item` or a field of `shade`.
 * - Each write is one transaction with its `admin_audit_event`.
 */
import type {
  BarcodeAdminErrorCode,
  BarcodeCandidate,
  BarcodeCandidateRequest,
  BarcodeConflictItem,
  BarcodeCoverageBrand,
  BarcodeCoverageResponse,
  BarcodeExpectation,
  BarcodeLookupItem,
  BarcodeMoveRequest,
  BarcodeShadeRef,
  LearnedBarcodeCount,
  SharedBarcodeSource,
} from "swatchwatch-shared";
import type { PoolClient, QueryResultRow } from "pg";
import { recordAdminAuditEvent } from "./admin-users";
import { ensureShadeSku, gtinLookupKeys, hasValidGtinCheckDigit, normalizeGtin } from "./barcodes";
import { readRuntimeIntegerSetting, runtimeIntegerSetting } from "./runtime-settings";
import { isoUtcSql } from "./sources-admin";

type Run = <R extends QueryResultRow = QueryResultRow>(sql: string, params?: unknown[]) => Promise<{ rows: R[] }>;
type Client = Pick<PoolClient, "query">;

export class BarcodeAdminError extends Error {
  constructor(
    readonly status: 404 | 409,
    readonly code: BarcodeAdminErrorCode,
    message: string
  ) {
    super(message);
    this.name = "BarcodeAdminError";
  }
}

const PROMOTION_SETTING = "BARCODE_PROMOTION_MIN_USERS";

/**
 * `BARCODE_PROMOTION_MIN_USERS`: how many users must have learned the same code for the same polish
 * before an admin may share it. An admin changes it on the Settings tab (`runtime-settings.ts`, which
 * holds its range). Null (off) at 0 and for anything that is not valid, so a typo never shares anything.
 */
export function promotionMinUsers(env: NodeJS.ProcessEnv = process.env): number | null {
  return runtimeIntegerSetting(PROMOTION_SETTING, env) || null;
}

// ---------------------------------------------------------------------------
// Coverage
// ---------------------------------------------------------------------------

/** Learned codes on the shade they resolve to: an admin merge is followed as the scan does. */
const LEARNED_SQL = `
  learned AS (
    SELECT ub.gtin, sh.shade_id, sh.brand_id, sh.status = 'user_submitted' AS private, sh.status = 'active' AS active
    FROM user_shade_barcode ub
    JOIN shade src ON src.shade_id = ub.shade_id
    JOIN shade sh ON sh.shade_id = COALESCE(src.merged_into_shade_id, src.shade_id)
  )`;

const COVERAGE_SQL = `
  WITH ${LEARNED_SQL},
  shared AS (
    SELECT k.shade_id, s.brand_id
    FROM barcode bc
    JOIN sku k ON k.sku_id = bc.sku_id
    JOIN shade s ON s.shade_id = k.shade_id
    WHERE bc.retired_at IS NULL
  ),
  polishes AS (
    SELECT s.brand_id,
           count(*) FILTER (WHERE c.shade_id IS NOT NULL) AS with_code,
           count(*) FILTER (WHERE c.shade_id IS NULL) AS without_code
    FROM shade s
    LEFT JOIN (SELECT DISTINCT shade_id FROM shared) c ON c.shade_id = s.shade_id
    WHERE s.status = 'active' AND s.merged_into_shade_id IS NULL AND s.product_category <> 'accessory'
    GROUP BY s.brand_id
  ),
  shared_codes AS (SELECT brand_id, count(*) AS codes FROM shared GROUP BY brand_id),
  learned_codes AS (
    SELECT brand_id, count(DISTINCT gtin) AS codes, count(DISTINCT shade_id) AS shades
    FROM learned WHERE active GROUP BY brand_id
  ),
  coverage AS (
    SELECT b.brand_id,
           b.name_canonical AS brand,
           COALESCE(p.with_code, 0)::int AS with_code,
           COALESCE(p.without_code, 0)::int AS without_code,
           COALESCE(sc.codes, 0)::int AS shared_codes,
           COALESCE(lc.codes, 0)::int AS learned_codes,
           COALESCE(lc.shades, 0)::int AS learned_shades
    FROM brand b
    LEFT JOIN polishes p ON p.brand_id = b.brand_id
    LEFT JOIN shared_codes sc ON sc.brand_id = b.brand_id
    LEFT JOIN learned_codes lc ON lc.brand_id = b.brand_id
    WHERE p.brand_id IS NOT NULL OR sc.brand_id IS NOT NULL
  )`;

export async function loadCoverage(run: Run, page: number, pageSize: number): Promise<BarcodeCoverageResponse> {
  const [brands, totals] = await Promise.all([
    run<Omit<BarcodeCoverageBrand, "brandId"> & { brandId: string }>(
      `${COVERAGE_SQL}
       SELECT brand_id::text AS "brandId", brand, with_code AS "shadesWithCode", without_code AS "shadesWithoutCode",
              shared_codes AS "sharedCodes", learned_codes AS "learnedCodes", learned_shades AS "learnedShades"
       FROM coverage
       ORDER BY without_code DESC, brand, brand_id
       LIMIT $1 OFFSET $2`,
      [pageSize, (page - 1) * pageSize]
    ),
    run<BarcodeCoverageResponse["totals"]>(
      `${COVERAGE_SQL}
       SELECT count(*)::int AS brands,
              COALESCE(sum(with_code), 0)::int AS "shadesWithCode",
              COALESCE(sum(without_code), 0)::int AS "shadesWithoutCode",
              COALESCE(sum(shared_codes), 0)::int AS "sharedCodes",
              COALESCE(sum(learned_codes), 0)::int AS "learnedCodes",
              COALESCE(sum(learned_shades), 0)::int AS "learnedShades"
       FROM coverage`
    ),
  ]);
  return {
    brands: brands.rows.map((row) => ({ ...row, brandId: Number(row.brandId) })),
    totals: totals.rows[0],
    page,
    pageSize,
  };
}

// ---------------------------------------------------------------------------
// One code
// ---------------------------------------------------------------------------

interface ShadeColumns {
  shadeId: string | null;
  brand: string | null;
  name: string | null;
  active: boolean | null;
}

function shadeRef(row: ShadeColumns): BarcodeShadeRef | null {
  if (row.shadeId === null) return null;
  return { shadeId: Number(row.shadeId), brand: row.brand ?? "", name: row.name ?? "", active: Boolean(row.active) };
}

/** Who learned each code, as counts per polish; the most first, all private polishes as one line. */
async function learnedCounts(run: Run, gtins: string[]): Promise<Map<string, LearnedBarcodeCount[]>> {
  const result = await run<ShadeColumns & { gtin: string; userCount: number }>(
    `WITH ${LEARNED_SQL}
     SELECT l.gtin,
            CASE WHEN l.private THEN NULL ELSE l.shade_id END::text AS "shadeId",
            CASE WHEN l.private THEN NULL ELSE b.name_canonical END AS brand,
            CASE WHEN l.private THEN NULL ELSE s.shade_name_canonical END AS name,
            bool_and(l.active) AS active,
            count(*)::int AS "userCount"
     FROM learned l
     JOIN shade s ON s.shade_id = l.shade_id
     JOIN brand b ON b.brand_id = l.brand_id
     WHERE l.gtin = ANY($1::text[])
     GROUP BY 1, 2, 3, 4
     ORDER BY 1, 6 DESC, 2 NULLS LAST`,
    [gtins]
  );
  const counts = new Map<string, LearnedBarcodeCount[]>();
  for (const row of result.rows) {
    const list = counts.get(row.gtin) ?? [];
    list.push({ shade: shadeRef(row), userCount: row.userCount });
    counts.set(row.gtin, list);
  }
  return counts;
}

/**
 * What a code answers, by the keys a scan of it is looked up by (`gtinLookupKeys`, then the code as
 * typed, as `resolveByBarcode` does). Null when the text is no barcode and no stored code.
 */
export async function lookupBarcode(run: Run, input: string): Promise<BarcodeLookupItem[] | null> {
  const keys = gtinLookupKeys(input);
  const stored = [...new Set([...keys, input])];
  const [shared, learned] = await Promise.all([
    run<
      ShadeColumns & {
        gtin: string;
        source: SharedBarcodeSource;
        sourceName: string | null;
        createdAt: string;
        retired: boolean;
        decidedAt: string | null;
        decidedBy: string | null;
      }
    >(
      `SELECT bc.gtin, bc.source,
              COALESCE(ds.metadata->>'displayName', ds.name) AS "sourceName",
              ${isoUtcSql("bc.created_at")} AS "createdAt",
              bc.retired_at IS NOT NULL AS retired,
              ${isoUtcSql("bc.decided_at")} AS "decidedAt",
              CASE WHEN bc.decided_by_user_id IS NOT NULL
                THEN COALESCE(a.email, a.handle, 'user #' || bc.decided_by_user_id) END AS "decidedBy",
              s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name,
              s.status = 'active' AS active
       FROM barcode bc
       JOIN sku k ON k.sku_id = bc.sku_id
       LEFT JOIN shade s ON s.shade_id = k.shade_id
       LEFT JOIN brand b ON b.brand_id = s.brand_id
       LEFT JOIN external_product ep ON ep.external_product_id = bc.external_product_id
       LEFT JOIN data_source ds ON ds.data_source_id = ep.data_source_id
       LEFT JOIN app_user a ON a.user_id = bc.decided_by_user_id
       WHERE bc.gtin = ANY($1::text[])`,
      [stored]
    ),
    learnedCounts(run, keys),
  ]);

  const items = stored.flatMap((gtin): BarcodeLookupItem[] => {
    const row = shared.rows.find((candidate) => candidate.gtin === gtin);
    const counts = learned.get(gtin) ?? [];
    if (!row && counts.length === 0) return [];
    return [
      {
        gtin,
        checkDigitValid: hasValidGtinCheckDigit(gtin),
        shared: row
          ? {
              shade: shadeRef(row),
              source: row.source,
              sourceName: row.sourceName,
              createdAt: row.createdAt,
              retired: row.retired,
              decidedAt: row.decidedAt,
              decidedBy: row.decidedBy,
            }
          : null,
        learned: counts,
      },
    ];
  });
  if (items.length > 0) return items;
  if (keys.length === 0) return null;
  return [{ gtin: keys[0], checkDigitValid: hasValidGtinCheckDigit(keys[0]), shared: null, learned: [] }];
}

// ---------------------------------------------------------------------------
// Corrections
// ---------------------------------------------------------------------------

const polishText = (shade: BarcodeShadeRef | null) => (shade ? `${shade.brand} ${shade.name}` : null);

/** The catalog shade a code may answer, locked so that it is not merged or hidden meanwhile. */
async function lockActiveShade(client: Client, shadeId: number): Promise<BarcodeShadeRef> {
  const found = await client.query<ShadeColumns>(
    `SELECT s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name, true AS active
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE s.shade_id = $1 AND s.status = 'active' AND s.merged_into_shade_id IS NULL
     FOR SHARE OF s`,
    [shadeId]
  );
  const shade = found.rows[0] && shadeRef(found.rows[0]);
  if (!shade) throw new BarcodeAdminError(409, "shade_not_active", "That polish is not in the catalog any more. Pick another one.");
  return shade;
}

interface LockedBarcode {
  barcodeId: string;
  shade: BarcodeShadeRef | null;
  retired: boolean;
  source: SharedBarcodeSource;
  externalProductId: string | null;
}

/**
 * Two statements on purpose: a statement that waited for the lock re-checks its join against the SKU
 * it first read, so after another admin's move it would find no row at all.
 */
async function lockBarcode(client: Client, gtin: string): Promise<LockedBarcode | null> {
  const locked = await client.query<{ barcodeId: string }>(
    `SELECT barcode_id::text AS "barcodeId" FROM barcode WHERE gtin = $1 FOR UPDATE`,
    [gtin]
  );
  if (!locked.rows[0]) return null;
  const found = await client.query<ShadeColumns & Omit<LockedBarcode, "shade">>(
    `SELECT bc.barcode_id::text AS "barcodeId", bc.source, bc.external_product_id::text AS "externalProductId",
            bc.retired_at IS NOT NULL AS retired,
            s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name,
            s.status = 'active' AS active
     FROM barcode bc
     JOIN sku k ON k.sku_id = bc.sku_id
     LEFT JOIN shade s ON s.shade_id = k.shade_id
     LEFT JOIN brand b ON b.brand_id = s.brand_id
     WHERE bc.barcode_id = $1`,
    [locked.rows[0].barcodeId]
  );
  const row = found.rows[0];
  return row ? { ...row, shade: shadeRef(row) } : null;
}

/** The code as the admin saw it when confirming, or a refusal. */
async function lockExpected(client: Client, expected: BarcodeExpectation): Promise<LockedBarcode> {
  const current = await lockBarcode(client, expected.gtin);
  if (!current) throw new BarcodeAdminError(404, "barcode_not_shared", "This code is not shared, so there is nothing to correct.");
  if ((current.shade?.shadeId ?? null) !== expected.expectedShadeId || current.retired !== expected.expectedRetired) {
    throw new BarcodeAdminError(409, "barcode_changed", "This code was changed in the meantime. Look at it again before you correct it.");
  }
  return current;
}

/**
 * Puts the code on the shade's SKU, in service. The product it came from is cleared: jobs that move a
 * product's codes to another shade (`collection-names.ts`) must leave a decided one alone.
 */
async function assignBarcode(
  client: Client,
  barcodeId: string,
  input: { shadeId: number; source: "admin" | "learned"; adminUserId: number }
): Promise<void> {
  const sku = await ensureShadeSku(client, input.shadeId);
  await client.query(
    `UPDATE barcode
     SET sku_id = $2, source = $3, external_product_id = NULL,
         retired_at = NULL, decided_at = now(), decided_by_user_id = $4
     WHERE barcode_id = $1`,
    [barcodeId, sku?.skuId, input.source, input.adminUserId]
  );
}

/** Points a shared code at another catalog shade; for a retired one, also puts it back in service. */
export async function moveBarcode(client: Client, request: BarcodeMoveRequest, adminUserId: number): Promise<void> {
  const target = await lockActiveShade(client, request.shadeId);
  const current = await lockExpected(client, request);
  if (current.shade?.shadeId === target.shadeId && !current.retired) return;
  await assignBarcode(client, current.barcodeId, { shadeId: target.shadeId, source: "admin", adminUserId });
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "barcode.move",
    changes: {
      gtin: request.gtin,
      shadeId: { from: current.shade?.shadeId ?? null, to: target.shadeId },
      polish: { from: polishText(current.shade), to: polishText(target) },
      retired: { from: current.retired, to: false },
      source: { from: current.source, to: "admin" },
      externalProductId: { from: current.externalProductId, to: null },
    },
  });
}

/**
 * Takes a shared code out of service. The row stays, so no feed can bring it back, and on the polish
 * it was on: like a moved one it no longer belongs to a store product (`assignBarcode`).
 */
export async function retireBarcode(client: Client, request: BarcodeExpectation, adminUserId: number): Promise<void> {
  const current = await lockExpected(client, request);
  if (current.retired) return;
  await client.query(
    `UPDATE barcode
     SET retired_at = now(), decided_at = now(), decided_by_user_id = $2, external_product_id = NULL
     WHERE barcode_id = $1`,
    [current.barcodeId, adminUserId]
  );
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "barcode.retire",
    changes: {
      gtin: request.gtin,
      shadeId: { from: current.shade?.shadeId ?? null, to: null },
      polish: { from: polishText(current.shade), to: null },
      retired: { from: false, to: true },
      externalProductId: { from: current.externalProductId, to: null },
    },
  });
}

// ---------------------------------------------------------------------------
// Codes several users learned
// ---------------------------------------------------------------------------

/**
 * Codes at least $1 users learned, all of them for one shade that is in the catalog, and that answer
 * nobody else yet. A dismissed one is left out while its shade and its count stay the same.
 */
const CANDIDATES_SQL = `
  WITH ${LEARNED_SQL},
  agreed AS (
    SELECT gtin, min(shade_id) AS shade_id, count(*)::int AS user_count
    FROM learned
    GROUP BY gtin
    HAVING count(DISTINCT shade_id) = 1 AND bool_and(active) AND count(*) >= $1
  ),
  candidate AS (
    SELECT a.gtin, a.shade_id, a.user_count, bc.retired_at
    FROM agreed a
    LEFT JOIN barcode bc ON bc.gtin = a.gtin
    WHERE (bc.barcode_id IS NULL OR bc.retired_at IS NOT NULL)
      AND NOT EXISTS (
        SELECT 1
        FROM barcode_candidate_dismissal d
        JOIN shade ds ON ds.shade_id = d.shade_id
        WHERE d.gtin = a.gtin
          AND COALESCE(ds.merged_into_shade_id, ds.shade_id) = a.shade_id
          AND d.user_count = a.user_count
      )
  )`;

interface CandidateRow extends ShadeColumns {
  gtin: string;
  userCount: number;
  retiredAt: string | null;
}

const CANDIDATE_SELECT = `
  SELECT c.gtin, c.user_count AS "userCount", ${isoUtcSql("c.retired_at")} AS "retiredAt",
         s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name, true AS active
  FROM candidate c
  JOIN shade s ON s.shade_id = c.shade_id
  JOIN brand b ON b.brand_id = s.brand_id`;

export async function loadCandidates(
  run: Run,
  minUsers: number,
  page: number,
  pageSize: number
): Promise<{ candidates: BarcodeCandidate[]; total: number }> {
  const [rows, total] = await Promise.all([
    run<CandidateRow>(`${CANDIDATES_SQL} ${CANDIDATE_SELECT} ORDER BY c.user_count DESC, c.gtin LIMIT $2 OFFSET $3`, [
      minUsers,
      pageSize,
      (page - 1) * pageSize,
    ]),
    run<{ total: number }>(`${CANDIDATES_SQL} SELECT count(*)::int AS total FROM candidate`, [minUsers]),
  ]);
  return {
    candidates: rows.rows.map((row) => ({
      gtin: row.gtin,
      checkDigitValid: hasValidGtinCheckDigit(row.gtin),
      shade: shadeRef(row) as BarcodeShadeRef,
      userCount: row.userCount,
      retiredAt: row.retiredAt,
    })),
    total: total.rows[0].total,
  };
}

/**
 * Codes that stand for two polishes: learned for more than one, or learned for another catalog polish
 * than the one the shared code answers. At least one of them is in the catalog, or nobody could act.
 */
const CONFLICTS_SQL = `
  WITH ${LEARNED_SQL},
  conflict AS (
    SELECT l.gtin, bc.shade_id AS shared_shade_id, count(*) AS user_count
    FROM learned l
    LEFT JOIN (
      SELECT b.gtin, k.shade_id FROM barcode b JOIN sku k ON k.sku_id = b.sku_id
      WHERE b.retired_at IS NULL AND k.shade_id IS NOT NULL
    ) bc ON bc.gtin = l.gtin
    GROUP BY l.gtin, bc.shade_id
    HAVING bool_or(NOT l.private AND l.shade_id IS DISTINCT FROM bc.shade_id)
       AND (bc.shade_id IS NOT NULL OR count(DISTINCT l.shade_id) > 1)
  )`;

export async function loadConflicts(
  run: Run,
  page: number,
  pageSize: number
): Promise<{ conflicts: BarcodeConflictItem[]; total: number }> {
  const [rows, total] = await Promise.all([
    run<ShadeColumns & { gtin: string }>(
      `${CONFLICTS_SQL}
       SELECT c.gtin, s.shade_id::text AS "shadeId", b.name_canonical AS brand, s.shade_name_canonical AS name,
              s.status = 'active' AS active
       FROM conflict c
       LEFT JOIN shade s ON s.shade_id = c.shared_shade_id
       LEFT JOIN brand b ON b.brand_id = s.brand_id
       ORDER BY c.user_count DESC, c.gtin
       LIMIT $1 OFFSET $2`,
      [pageSize, (page - 1) * pageSize]
    ),
    run<{ total: number }>(`${CONFLICTS_SQL} SELECT count(*)::int AS total FROM conflict`),
  ]);
  const learned = rows.rows.length > 0 ? await learnedCounts(run, rows.rows.map((row) => row.gtin)) : new Map();
  return {
    conflicts: rows.rows.map((row) => ({ gtin: row.gtin, shared: shadeRef(row), learned: learned.get(row.gtin) ?? [] })),
    total: total.rows[0].total,
  };
}

/** The candidate as the admin saw it, by the same rule as the list, or a refusal. */
async function requireCandidate(client: Client, request: BarcodeCandidateRequest, minUsers: number | null): Promise<BarcodeShadeRef> {
  if (minUsers === null) {
    throw new BarcodeAdminError(409, "promotion_off", "Sharing codes that users learned is switched off.");
  }
  const found = await client.query<CandidateRow>(`${CANDIDATES_SQL} ${CANDIDATE_SELECT} WHERE c.gtin = $2`, [minUsers, request.gtin]);
  const row = found.rows[0];
  const shade = row && shadeRef(row);
  if (!shade || shade.shadeId !== request.shadeId || row.userCount !== request.userCount) throw candidateChanged();
  return shade;
}

const candidateChanged = () =>
  new BarcodeAdminError(409, "candidate_changed", "What users learned about this code has changed. Look at the list again.");

/**
 * Shares a learned code with everyone. Only the code and its polish go into the catalog, never who learned it.
 * Reads the number of people from the database, not `promotionMinUsers()`: an instance that has not
 * loaded the overrides must not share while an admin has it off.
 */
export async function promoteCandidate(client: Client, request: BarcodeCandidateRequest, adminUserId: number): Promise<void> {
  const minUsers = (await readRuntimeIntegerSetting(client, PROMOTION_SETTING)) || null;
  const shade = await requireCandidate(client, request, minUsers);
  await lockActiveShade(client, shade.shadeId);
  const retired = await lockBarcode(client, request.gtin);
  if (retired) {
    if (!retired.retired) throw candidateChanged();
    await assignBarcode(client, retired.barcodeId, { shadeId: shade.shadeId, source: "learned", adminUserId });
  } else {
    const sku = await ensureShadeSku(client, shade.shadeId);
    const format = request.gtin.length === 13 && request.gtin.startsWith("0") ? "upc_a" : undefined;
    // A feed may have written the code since the lines above.
    const inserted = await client.query(
      `INSERT INTO barcode (sku_id, gtin, barcode_type, is_primary, source, decided_at, decided_by_user_id)
       VALUES ($1, $2, $3, false, 'learned', now(), $4)
       ON CONFLICT (gtin) DO NOTHING`,
      [sku?.skuId, request.gtin, normalizeGtin(request.gtin, format)?.barcodeType ?? null, adminUserId]
    );
    if (inserted.rowCount === 0) throw candidateChanged();
  }
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "barcode.promote",
    changes: {
      gtin: request.gtin,
      shadeId: { from: retired?.shade?.shadeId ?? null, to: shade.shadeId },
      polish: { from: polishText(retired?.shade ?? null), to: polishText(shade) },
      userCount: request.userCount,
    },
  });
}

/** Leaves a learned code private; it is offered again when its shade or its count changes. */
export async function dismissCandidate(
  client: Client,
  request: BarcodeCandidateRequest,
  adminUserId: number,
  minUsers: number | null
): Promise<void> {
  const shade = await requireCandidate(client, request, minUsers);
  await client.query(
    `INSERT INTO barcode_candidate_dismissal (gtin, shade_id, user_count, dismissed_by_user_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (gtin) DO UPDATE
       SET shade_id = EXCLUDED.shade_id, user_count = EXCLUDED.user_count,
           dismissed_by_user_id = EXCLUDED.dismissed_by_user_id, dismissed_at = now()`,
    [request.gtin, shade.shadeId, request.userCount, adminUserId]
  );
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "barcode.dismiss",
    changes: { gtin: request.gtin, shadeId: shade.shadeId, polish: polishText(shade), userCount: request.userCount },
  });
}
