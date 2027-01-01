import type { PoolClient } from "pg";
import {
  VENDOR_HEX_SOURCES,
  isThermal,
  normalizeHexColor,
  type ExtraColor,
  type HexLabelPromoteResponse,
  type VendorHexSource,
} from "swatchwatch-shared";
import { recordAdminAuditEvent } from "./admin-users";
import { readExtraColor, sameExtraColor, writeExtraColor } from "./extra-color";

/**
 * `shade.vendor_hex` provenance (#321, decision D12; migration
 * 20261020024540860_shade-vendor-hex-provenance).
 *
 * An admin may promote a shade's manual ground-truth label (`color_training_sample`,
 * `source_type = 'manual'`) to its `vendor_hex`. The promoted value is marked
 * `vendor_hex_source = 'manual_label'` and **ingestion never overwrites it**: re-ingesting the
 * product only records the vendor's latest hex in `vendor_hex_previous`, which Undo restores.
 * Deleting the promoted label keeps the hex (the FK is ON DELETE SET NULL). A color an admin types while
 * approving a submission is stored the same way, without a label (`setReviewedVendorHex`, #1158).
 *
 * A thermal's label has two colors (#1070): promoting writes the first to `vendor_hex` and the second to
 * `shade_extra_color`, in one transaction with one audit row, and Undo takes both back.
 */

export const VENDOR_HEX_SOURCE_VENDOR: VendorHexSource = "vendor";
export const VENDOR_HEX_SOURCE_MANUAL_LABEL: VendorHexSource = "manual_label";
/** Picked by the user who made the polish (#1039); any vendor's color replaces it. */
export const VENDOR_HEX_SOURCE_USER: VendorHexSource = "user";

export interface ShadeVendorHexState {
  vendorHex: string | null;
  vendorHexSource: VendorHexSource | null;
  vendorHexPrevious: string | null;
}

export interface IngestedVendorHexPlan extends ShadeVendorHexState {
  /** True when `vendor_hex` itself changes (the ingest stamps `vendor_hex_set_at`). */
  vendorHexChanged: boolean;
}

function asSource(value: unknown): VendorHexSource | null {
  return VENDOR_HEX_SOURCES.find((source) => source === value) ?? null;
}

/**
 * What an ingest writes to the vendor hex columns. Pure.
 *
 * `overwrite` is the connector's rule for vendor data: true replaces a stored hex with a new
 * non-null one, false only fills an empty one. A `manual_label` hex is never replaced; the
 * incoming vendor hex goes to `vendor_hex_previous` under the same rule, so Undo restores
 * current vendor data. A `user` hex is a user's pick and no vendor data: it counts as empty, so also a
 * source that only fills replaces it (#1039).
 */
export function planIngestedVendorHex(
  current: ShadeVendorHexState | null,
  incoming: string | null,
  overwrite: boolean
): IngestedVendorHexPlan {
  const state: ShadeVendorHexState = current
    ? { ...current, vendorHexSource: asSource(current.vendorHexSource) }
    : { vendorHex: null, vendorHexSource: null, vendorHexPrevious: null };

  if (state.vendorHexSource === VENDOR_HEX_SOURCE_MANUAL_LABEL) {
    const previous =
      incoming && (overwrite || state.vendorHexPrevious === null) ? incoming : state.vendorHexPrevious;
    return { ...state, vendorHexPrevious: previous, vendorHexChanged: false };
  }

  const isEmpty = state.vendorHex === null || state.vendorHexSource === VENDOR_HEX_SOURCE_USER;
  const vendorHex = incoming && (overwrite || isEmpty) ? incoming : state.vendorHex;
  const vendorHexSource = incoming && vendorHex === incoming ? VENDOR_HEX_SOURCE_VENDOR : state.vendorHexSource;
  return {
    vendorHex,
    vendorHexSource,
    vendorHexPrevious: state.vendorHexPrevious,
    vendorHexChanged: vendorHex !== state.vendorHex,
  };
}

/** Columns an ingest reads (inside its transaction, `FOR UPDATE`) before planning. */
export const SHADE_VENDOR_HEX_COLUMNS = `vendor_hex AS "vendorHex",
       vendor_hex_source AS "vendorHexSource",
       vendor_hex_previous AS "vendorHexPrevious"`;

/**
 * SET fragment for an ingest's shade UPDATE, writing a `planIngestedVendorHex` result:
 * `vendorHexParam` (e.g. `$3`) holds `plan.vendorHex`; `$first`, `$first+1`, `$first+2` hold
 * `ingestedVendorHexParams(plan)` (source, previous, changed flag).
 */
export function ingestedVendorHexSetSql(vendorHexParam: string, firstParam: number): string {
  const p = (offset: number) => `$${firstParam + offset}`;
  return `vendor_hex = ${vendorHexParam}::text,
         vendor_hex_source = ${p(0)}::text,
         vendor_hex_previous = ${p(1)}::text,
         vendor_hex_set_at = CASE WHEN ${p(2)}::boolean THEN now() ELSE vendor_hex_set_at END`;
}

/** The `$first…$first+2` values for `ingestedVendorHexSetSql` (vendor_hex itself goes in its own param). */
export function ingestedVendorHexParams(plan: IngestedVendorHexPlan): [string | null, string | null, boolean] {
  return [plan.vendorHexSource, plan.vendorHexPrevious, plan.vendorHexChanged];
}

// ── Promote / undo (admin) ──────────────────────────────────────────────────

interface LockedLabelRow {
  labelId: string;
  shadeId: string;
  hex: string | null;
  trainingStatus: string | null;
  extraColor: ExtraColor | null;
}

interface LockedShadeRow {
  shadeId: string;
  status: string | null;
  vendorHex: string | null;
  vendorHexSource: string | null;
  vendorHexLabelId: string | null;
  vendorHexPrevious: string | null;
  finish: string | null;
  finishes: string[] | null;
}

type PromotionRow = Omit<LockedShadeRow, "status" | "finish" | "finishes">;

export type PromotionResult =
  | { ok: true; body: HexLabelPromoteResponse }
  | { ok: false; status: 404 | 409; error: string };

const LOCK_SHADE_SQL = `SELECT shade_id::text AS "shadeId",
         status,
         vendor_hex AS "vendorHex",
         vendor_hex_source AS "vendorHexSource",
         vendor_hex_label_id::text AS "vendorHexLabelId",
         vendor_hex_previous AS "vendorHexPrevious",
         finish,
         finishes
       FROM shade
       WHERE shade_id = $1
       FOR UPDATE`;

const PROMOTION_RETURNING = `shade_id::text AS "shadeId",
         vendor_hex AS "vendorHex",
         vendor_hex_source AS "vendorHexSource",
         vendor_hex_label_id::text AS "vendorHexLabelId",
         vendor_hex_previous AS "vendorHexPrevious"`;

async function toResponse(
  client: Pick<PoolClient, "query">,
  row: PromotionRow,
  changed: boolean
): Promise<HexLabelPromoteResponse> {
  const source = asSource(row.vendorHexSource);
  const promoted = source === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  return {
    shadeId: row.shadeId,
    vendorHex: row.vendorHex,
    vendorHexSource: source,
    promotedLabelId: promoted ? row.vendorHexLabelId : null,
    vendorHexPrevious: promoted ? row.vendorHexPrevious : null,
    extraColor: (await readExtraColor(client, row.shadeId)).color,
    changed,
  };
}

async function lockManualLabel(client: Pick<PoolClient, "query">, labelId: number): Promise<LockedLabelRow | null> {
  const result = await client.query<LockedLabelRow>(
    `SELECT training_sample_id::text AS "labelId",
            shade_id::text AS "shadeId",
            hex,
            training_status AS "trainingStatus",
            label_meta->'extraColor' AS "extraColor"
     FROM color_training_sample
     WHERE training_sample_id = $1
       AND source_type = 'manual'
       AND shade_id IS NOT NULL
     FOR UPDATE`,
    [labelId]
  );
  return result.rows[0] ?? null;
}

/**
 * Promote a manual label's hex to its shade's `vendor_hex`, inside the caller's transaction.
 * 404: not a manual label. 409: the label is flagged unreliable (`rejected`), has no hex, or the
 * shade is a private `user_submitted` one. A label's second color counts only on a thermal: the plain
 * labeler does not show it, so on a polish that was wrongly taken for one it must not stand in the way.
 * A label without a second color leaves one alone that did not come from it. Idempotent: promoting the
 * already-promoted label with unchanged colors changes nothing and writes no audit row. Promoting again
 * after the label was re-saved with a new hex updates `vendor_hex` and keeps the original
 * `vendor_hex_previous`. `undo` (`lib/thermal-colors.ts`) goes into the audit row, which is then always
 * written: also a save that only moved a point can be undone.
 */
export async function promoteManualLabel(
  client: Pick<PoolClient, "query">,
  labelId: number,
  adminUserId: number,
  undo?: () => Promise<Record<string, unknown>>
): Promise<PromotionResult> {
  const label = await lockManualLabel(client, labelId);
  if (!label) return { ok: false, status: 404, error: "Label not found" };
  if (label.trainingStatus === "rejected") {
    return { ok: false, status: 409, error: "Label is flagged unreliable and cannot be promoted" };
  }
  if (label.trainingStatus !== "approved" || !label.hex) {
    return { ok: false, status: 409, error: "Label has no approved hex to promote" };
  }

  const shade = (await client.query<LockedShadeRow>(LOCK_SHADE_SQL, [label.shadeId])).rows[0];
  if (!shade) return { ok: false, status: 404, error: "Shade not found" };
  if (shade.status === "user_submitted") {
    return { ok: false, status: 409, error: "Private user-submitted shades cannot be promoted" };
  }

  // The label also holds where each color was picked; the shade takes the color and its state.
  const labeledExtra =
    label.extraColor && isThermal(shade) ? { hex: label.extraColor.hex, role: label.extraColor.role } : null;
  const stored = await readExtraColor(client, shade.shadeId);
  const extraColor = labeledExtra ?? (stored.labelId === label.labelId ? null : stored.color);
  const extraChanged = !sameExtraColor(stored.color, extraColor);

  const alreadyPromoted = shade.vendorHexSource === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  if (alreadyPromoted && shade.vendorHexLabelId === label.labelId && shade.vendorHex === label.hex && !extraChanged && !undo) {
    return { ok: true, body: await toResponse(client, shade, false) };
  }
  // A repeat promotion keeps the vendor hex the first one replaced.
  const previous = alreadyPromoted ? shade.vendorHexPrevious : shade.vendorHex;

  const updated = await client.query<PromotionRow>(
    `UPDATE shade
     SET vendor_hex = $2,
         vendor_hex_source = 'manual_label',
         vendor_hex_label_id = $3,
         vendor_hex_set_by_user_id = $4,
         vendor_hex_set_at = now(),
         vendor_hex_previous = $5,
         updated_at = now()
     WHERE shade_id = $1
     RETURNING ${PROMOTION_RETURNING}`,
    [shade.shadeId, label.hex, label.labelId, adminUserId, previous]
  );
  // Also when only the first color changed: "checked" was said of both.
  if (extraColor || extraChanged) {
    const labelId = labeledExtra ? label.labelId : stored.labelId;
    await writeExtraColor(client, shade.shadeId, extraColor, { labelId, adminUserId });
  }

  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "shade.vendor_hex_promote",
    changes: {
      shadeId: shade.shadeId,
      labelId: label.labelId,
      vendorHex: { from: shade.vendorHex, to: label.hex },
      vendorHexSource: { from: shade.vendorHexSource, to: VENDOR_HEX_SOURCE_MANUAL_LABEL },
      ...extraColorChange(stored.color, extraColor),
      ...(undo ? { undo: await undo() } : {}),
    },
  });

  return { ok: true, body: await toResponse(client, updated.rows[0], true) };
}

/**
 * The color an admin sent with the approval of a submission (#1158), inside the caller's transaction, which
 * holds the shade's row lock. Another color than the stored one is the admin's own pick, so it counts as
 * checked like a promoted label: same provenance, same audit action, and Undo gives the replaced color back.
 * The color the shade already has, in any spelling, changes nothing: whose it is stays as it was. Null clears.
 */
export async function setReviewedVendorHex(
  client: Pick<PoolClient, "query">,
  shadeId: number,
  hex: string | null,
  adminUserId: number
): Promise<void> {
  const { rows } = await client.query<ShadeVendorHexState>(
    `SELECT ${SHADE_VENDOR_HEX_COLUMNS} FROM shade WHERE shade_id = $1`,
    [shadeId]
  );
  const [current] = rows;
  if (!current || current.vendorHex === hex || (hex && normalizeHexColor(current.vendorHex) === hex)) return;

  if (!hex) {
    await client.query(
      `UPDATE shade
       SET vendor_hex = NULL,
           vendor_hex_source = NULL,
           vendor_hex_label_id = NULL,
           vendor_hex_set_by_user_id = NULL,
           vendor_hex_set_at = now(),
           vendor_hex_previous = NULL
       WHERE shade_id = $1`,
      [shadeId]
    );
    return;
  }

  const wasChecked = current.vendorHexSource === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  await client.query(
    `UPDATE shade
     SET vendor_hex = $2,
         vendor_hex_source = 'manual_label',
         vendor_hex_label_id = NULL,
         vendor_hex_set_by_user_id = $3,
         vendor_hex_set_at = now(),
         vendor_hex_previous = $4
     WHERE shade_id = $1`,
    [shadeId, hex, adminUserId, wasChecked ? current.vendorHexPrevious : current.vendorHex]
  );
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "shade.vendor_hex_promote",
    changes: {
      shadeId: String(shadeId),
      labelId: null,
      vendorHex: { from: current.vendorHex, to: hex },
      vendorHexSource: { from: current.vendorHexSource, to: VENDOR_HEX_SOURCE_MANUAL_LABEL },
    },
  });
}

/** The second color's part of an audit record; nothing for a shade that has none before and after. */
export function extraColorChange(from: ExtraColor | null, to: ExtraColor | null) {
  const plain = (color: ExtraColor | null) => color && { hex: color.hex, role: color.role };
  return from || to ? { extraColor: { from: plain(from), to: plain(to) } } : {};
}

/**
 * What a promotion replaced, by its audit record. `source` is whose the hex was: a user's pick, unless a
 * vendor's color has taken its place in `vendor_hex_previous` since; else a vendor's. `extraColor` is the second
 * color before the first label: a color typed in shade review (#1158) can come before it and has none to give.
 * `byLabel`: some label was promoted since, or nothing is recorded.
 */
async function beforePromotion(
  client: Pick<PoolClient, "query">,
  shade: Pick<LockedShadeRow, "shadeId" | "vendorHexPrevious">
): Promise<{ source: VendorHexSource; extraColor: ExtraColor | null; byLabel: boolean }> {
  const { rows } = await client.query<{
    hex: string | null;
    source: string | null;
    labelId: string | null;
    extraColor: ExtraColor | null;
  }>(
    `WITH promotions AS (
       SELECT admin_audit_event_id AS id, created_at, changes
       FROM admin_audit_event
       WHERE action = 'shade.vendor_hex_promote'
         AND changes->>'shadeId' = $1::text
         AND changes->'vendorHexSource' IS NOT NULL
     ), replaced AS (
       SELECT id, changes
       FROM promotions
       WHERE changes->'vendorHexSource'->>'from' IS DISTINCT FROM '${VENDOR_HEX_SOURCE_MANUAL_LABEL}'
       ORDER BY created_at DESC
       LIMIT 1
     )
     SELECT replaced.changes->'vendorHex'->>'from' AS hex,
            replaced.changes->'vendorHexSource'->>'from' AS source,
            label.changes->>'labelId' AS "labelId",
            NULLIF(label.changes->'extraColor'->'from', 'null'::jsonb) AS "extraColor"
     FROM replaced
     LEFT JOIN LATERAL (
       SELECT changes
       FROM promotions
       WHERE id >= replaced.id
         AND changes->>'labelId' IS NOT NULL
       ORDER BY id
       LIMIT 1
     ) label ON true`,
    [shade.shadeId]
  );
  const [before] = rows;
  const isUsers = before?.source === VENDOR_HEX_SOURCE_USER && before.hex === shade.vendorHexPrevious;
  return {
    source: isUsers ? VENDOR_HEX_SOURCE_USER : VENDOR_HEX_SOURCE_VENDOR,
    extraColor: before?.extraColor ?? null,
    byLabel: !before || before.labelId !== null,
  };
}

/**
 * Undo a promotion on a shade, inside the caller's transaction: restore `vendor_hex_previous`
 * (`vendor_hex_source` back to what it was, or NULL when there was no vendor hex) and clear the
 * provenance; the second color this label gave goes back to what it was before the promotion too. One that
 * came from elsewhere (a merge) stays, and one that was removed since stays removed. A no-op (changed: false,
 * no audit row) when the shade is not promoted.
 */
export async function demoteShadeVendorHex(
  client: Pick<PoolClient, "query">,
  shadeId: number | string,
  adminUserId: number
): Promise<PromotionResult> {
  const shade = (await client.query<LockedShadeRow>(LOCK_SHADE_SQL, [shadeId])).rows[0];
  if (!shade) return { ok: false, status: 404, error: "Shade not found" };
  const stored = await readExtraColor(client, shade.shadeId);
  if (shade.vendorHexSource !== VENDOR_HEX_SOURCE_MANUAL_LABEL) {
    return { ok: true, body: await toResponse(client, shade, false) };
  }

  const before = await beforePromotion(client, shade);
  const restoredSource = shade.vendorHexPrevious ? before.source : null;
  // Both without a label: it was deleted, or there never was one and the second color came from elsewhere.
  const cameWithIt = stored.labelId === shade.vendorHexLabelId && before.byLabel;
  const restoredExtra = stored.color && cameWithIt ? before.extraColor : stored.color;
  if (!sameExtraColor(stored.color, restoredExtra)) {
    await writeExtraColor(client, shade.shadeId, restoredExtra, { labelId: null, adminUserId });
  }
  const updated = await client.query<PromotionRow>(
    `UPDATE shade
     SET vendor_hex = $2,
         vendor_hex_source = $3,
         vendor_hex_label_id = NULL,
         vendor_hex_set_by_user_id = NULL,
         vendor_hex_set_at = now(),
         vendor_hex_previous = NULL,
         updated_at = now()
     WHERE shade_id = $1
     RETURNING ${PROMOTION_RETURNING}`,
    [shade.shadeId, shade.vendorHexPrevious, restoredSource]
  );

  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "shade.vendor_hex_demote",
    changes: {
      shadeId: shade.shadeId,
      labelId: shade.vendorHexLabelId,
      vendorHex: { from: shade.vendorHex, to: shade.vendorHexPrevious },
      vendorHexSource: { from: shade.vendorHexSource, to: restoredSource },
      ...extraColorChange(stored.color, restoredExtra),
    },
  });

  return { ok: true, body: await toResponse(client, updated.rows[0], true) };
}

/** Undo the promotion of a manual label (404 when it is not a manual label). */
export async function demoteManualLabel(
  client: Pick<PoolClient, "query">,
  labelId: number,
  adminUserId: number
): Promise<PromotionResult> {
  const label = await lockManualLabel(client, labelId);
  if (!label) return { ok: false, status: 404, error: "Label not found" };
  return demoteShadeVendorHex(client, label.shadeId, adminUserId);
}
