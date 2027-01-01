import type { PoolClient } from "pg";
import { recordAdminAuditEvent } from "./admin-users";
import { writeExtraColor } from "./extra-color";
import { VENDOR_HEX_SOURCE_MANUAL_LABEL, VENDOR_HEX_SOURCE_VENDOR, extraColorChange, promoteManualLabel } from "./vendor-hex";

/**
 * Hex Labeling → Thermals (#1070): both colors of one polish saved, the second one removed, and the one Undo
 * of either. Every step is one transaction with one audit row, and that row holds how everything was before
 * (`changes.undo.before`), so Undo puts back exactly that: who set what, points, checks and all. Nothing here
 * promotes a color the admin did not pick, and Remove does not touch the first color.
 */
type Client = Pick<PoolClient, "query">;

type StoredRow = Record<string, unknown>;

interface ColorsBefore {
  /** The `vendor_hex*` columns of the shade. */
  first: StoredRow & { vendor_hex: string | null; vendor_hex_source: string | null };
  /** The `shade_extra_color` row. */
  extra: (StoredRow & { hex: string; role: "cold" | "warm" }) | null;
  /** The manual label's `color_training_sample` row. */
  label: (StoredRow & { training_sample_id: number }) | null;
}

/** What a change left behind. Undo acts only while it is still so. */
type ColorsAfter = Record<string, unknown>;

export type ThermalStep =
  | { ok: true; undoId: string | null }
  | { ok: false; status: 404 | 409; error: string };

const FIRST_COLUMNS = [
  "vendor_hex",
  "vendor_hex_source",
  "vendor_hex_label_id",
  "vendor_hex_set_by_user_id",
  "vendor_hex_set_at",
  "vendor_hex_previous",
] as const;
const LABEL_COLUMNS = [
  "data_source_id",
  "image_id",
  "image_urls",
  "hex",
  "color_name",
  "brand_name",
  "training_status",
  "notes",
  "labeled_by_user_id",
  "label_meta",
  "updated_at",
] as const;
const EXTRA_COLUMNS = [
  "hex",
  "role",
  "label_id",
  "set_by_user_id",
  "set_at",
  "checked_by_user_id",
  "checked_at",
  "checked_first_hex",
] as const;

const objectOf = (alias: string, columns: readonly string[]) =>
  `jsonb_build_object(${columns.map((column) => `'${column}', ${alias}.${column}`).join(", ")})`;

/** The label first, then the shade: the order in which Promote locks them. */
async function lockShade(client: Client, shadeId: number): Promise<boolean> {
  await client.query(
    `SELECT 1 FROM color_training_sample WHERE shade_id = $1 AND source_type = 'manual' FOR UPDATE`,
    [shadeId]
  );
  const { rows } = await client.query(
    `SELECT 1 FROM shade WHERE shade_id = $1 AND status <> 'user_submitted' FOR UPDATE`,
    [shadeId]
  );
  return rows.length > 0;
}

async function colorsNow(client: Client, shadeId: number): Promise<ColorsBefore> {
  const { rows } = await client.query<ColorsBefore>(
    `SELECT ${objectOf("s", FIRST_COLUMNS)} AS first,
            (SELECT ${objectOf("x", EXTRA_COLUMNS)} FROM shade_extra_color x WHERE x.shade_id = s.shade_id AND x.position = 1) AS extra,
            (SELECT ${objectOf("l", ["training_sample_id", ...LABEL_COLUMNS])}
             FROM color_training_sample l
             WHERE l.shade_id = s.shade_id AND l.source_type = 'manual') AS label
     FROM shade s
     WHERE s.shade_id = $1`,
    [shadeId]
  );
  return rows[0];
}

/** `vendor_hex_previous` is left out: ingestion keeps it current under a promoted hex, which is no change of the colors. */
function mark({ first, extra, label }: ColorsBefore): ColorsAfter {
  return {
    hex: first.vendor_hex,
    source: first.vendor_hex_source,
    extraHex: extra?.hex ?? null,
    extraRole: extra?.role ?? null,
    extraSetAt: extra?.set_at ?? null,
    labelId: label?.training_sample_id ?? null,
    labelAt: label?.updated_at ?? null,
  };
}

async function latestUndoId(client: Client, shadeId: number): Promise<string | null> {
  const { rows } = await client.query<{ id: string }>(
    `SELECT admin_audit_event_id::text AS id
     FROM admin_audit_event
     WHERE changes->>'shadeId' = $1::text
       AND changes->'undo' IS NOT NULL
     ORDER BY admin_audit_event_id DESC
     LIMIT 1`,
    [String(shadeId)]
  );
  return rows[0]?.id ?? null;
}

/** Saves both colors (`saveLabel` writes the label and answers its id) and shows them to users. */
export async function saveThermalColors(
  client: Client,
  shadeId: number,
  adminUserId: number,
  saveLabel: () => Promise<number>
): Promise<ThermalStep> {
  if (!(await lockShade(client, shadeId))) return { ok: false, status: 404, error: "Shade not found" };
  const before = await colorsNow(client, shadeId);
  const promoted = await promoteManualLabel(client, await saveLabel(), adminUserId, async () => ({
    before,
    after: mark(await colorsNow(client, shadeId)),
  }));
  return promoted.ok ? { ok: true, undoId: await latestUndoId(client, shadeId) } : promoted;
}

/** Takes the second color off the shade and off its label. Without one: nothing happens, and there is no Undo. */
export async function removeThermalColor(client: Client, shadeId: number, adminUserId: number): Promise<ThermalStep> {
  if (!(await lockShade(client, shadeId))) return { ok: false, status: 404, error: "Shade not found" };
  const before = await colorsNow(client, shadeId);
  const labelHasOne = Boolean((before.label?.label_meta as StoredRow | null | undefined)?.extraColor);
  if (!before.extra && !labelHasOne) return { ok: true, undoId: null };
  await writeExtraColor(client, shadeId, null, { labelId: null, adminUserId });
  if (labelHasOne) {
    await client.query(
      `UPDATE color_training_sample
       SET label_meta = label_meta - 'extraColor',
           updated_at = now()
       WHERE training_sample_id = $1`,
      [before.label!.training_sample_id]
    );
  }
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: "shade.vendor_hex_demote",
    changes: {
      shadeId: String(shadeId),
      labelId: before.label ? String(before.label.training_sample_id) : null,
      ...extraColorChange(before.extra, null),
      undo: { before, after: mark(await colorsNow(client, shadeId)) },
    },
  });
  return { ok: true, undoId: await latestUndoId(client, shadeId) };
}

/** Puts back what the change `undoId` replaced. 409 when the colors or the label were changed again since. */
export async function undoThermalColors(
  client: Client,
  shadeId: number,
  undoId: number,
  adminUserId: number
): Promise<ThermalStep> {
  if (!(await lockShade(client, shadeId))) return { ok: false, status: 404, error: "Shade not found" };
  const { rows } = await client.query<{ undo: { before: ColorsBefore; after: ColorsAfter } }>(
    `SELECT changes->'undo' AS undo
     FROM admin_audit_event
     WHERE admin_audit_event_id = $1
       AND changes->>'shadeId' = $2::text
       AND changes->'undo' IS NOT NULL`,
    [undoId, String(shadeId)]
  );
  if (!rows[0]) return { ok: false, status: 404, error: "There is nothing to undo" };
  const { before, after } = rows[0].undo;
  const now = await colorsNow(client, shadeId);
  const current = mark(now);
  if (Object.keys(current).some((key) => current[key] !== after[key])) {
    return { ok: false, status: 409, error: "The colors have changed since. Look at them again." };
  }

  const firstChanged = now.first.vendor_hex !== before.first.vendor_hex || now.first.vendor_hex_source !== before.first.vendor_hex_source
    || now.first.vendor_hex_label_id !== before.first.vendor_hex_label_id;
  if (firstChanged) await restoreFirst(client, shadeId, before, now);
  await client.query(`DELETE FROM shade_extra_color WHERE shade_id = $1`, [shadeId]);
  if (before.extra) {
    await client.query(
      `INSERT INTO shade_extra_color (shade_id, position, ${EXTRA_COLUMNS.join(", ")})
       SELECT $1, 1, ${EXTRA_COLUMNS.map((column) => `r.${column}`).join(", ")}
       FROM jsonb_populate_record(NULL::shade_extra_color, $2::jsonb) r`,
      [shadeId, JSON.stringify(before.extra)]
    );
  }
  // The label last: the shade may point at one that goes away.
  if (before.label) {
    await client.query(
      `UPDATE color_training_sample AS l
       SET ${LABEL_COLUMNS.map((column) => `${column} = r.${column}`).join(", ")}
       FROM jsonb_populate_record(NULL::color_training_sample, $2::jsonb) r
       WHERE l.training_sample_id = $1`,
      [before.label.training_sample_id, JSON.stringify(before.label)]
    );
  } else if (now.label) {
    await client.query(`DELETE FROM color_training_sample WHERE training_sample_id = $1`, [now.label.training_sample_id]);
  }

  const restored = await colorsNow(client, shadeId);
  await recordAdminAuditEvent(client, {
    actorUserId: adminUserId,
    targetUserId: null,
    action: before.extra ? "shade.vendor_hex_promote" : "shade.vendor_hex_demote",
    changes: {
      shadeId: String(shadeId),
      undoes: String(undoId),
      ...(firstChanged ? { vendorHex: { from: now.first.vendor_hex, to: restored.first.vendor_hex } } : {}),
      ...extraColorChange(now.extra, before.extra),
    },
  });
  return { ok: true, undoId: null };
}

/**
 * The first color as it was. Under a promoted hex ingestion went on writing the store's color to
 * `vendor_hex_previous`: a promotion that comes back keeps that, and a store's color that was replaced
 * comes back as it is by now.
 */
async function restoreFirst(client: Client, shadeId: number, before: ColorsBefore, now: ColorsBefore): Promise<void> {
  const wasPromoted = before.first.vendor_hex_source === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  const latest = now.first.vendor_hex_previous as string | null;
  const isPromoted = now.first.vendor_hex_source === VENDOR_HEX_SOURCE_MANUAL_LABEL;
  let first: StoredRow = before.first;
  if (wasPromoted && isPromoted) first = { ...first, vendor_hex_previous: latest };
  else if (!wasPromoted && isPromoted && latest !== before.first.vendor_hex) {
    first = { ...first, vendor_hex: latest, vendor_hex_source: latest && VENDOR_HEX_SOURCE_VENDOR };
  }
  await client.query(
    `UPDATE shade AS s
     SET ${FIRST_COLUMNS.map((column) => `${column} = r.${column}`).join(", ")},
         updated_at = now()
     FROM jsonb_populate_record(NULL::shade, $2::jsonb) r
     WHERE s.shade_id = $1`,
    [shadeId, JSON.stringify(first)]
  );
}
