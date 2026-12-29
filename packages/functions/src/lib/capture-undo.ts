import type { PoolClient } from "pg";
import type { PolishStatus } from "swatchwatch-shared";
import type { LockedCaptureSession } from "./capture-session";
import { closeReviewSave, refuseReviewSave, restoreRow, ROW_BARE_SQL, type RowBefore } from "./capture-review-save";
import { isScanSaved, lockCaptureSession } from "./capture-session";

/**
 * Undo of the save a scan made (Rapid Add's "Undo" on the green line). Every save that carries a
 * `captureId` writes what it changed to `metadata.saveUndo` in its own transaction
 * (`recordSaveUndo`); `undoCaptureSave` puts exactly that back, once. When the polish was touched
 * after the save (another bottle, a note, a photo, a wear) nothing is changed, and a row that carries
 * the user's own details is never deleted, also when the save itself brought them (the add form).
 *
 * Inventory mode's two undos (`capture-auto-add.ts`, `capture-review-save.ts`) follow the same rules on
 * their own records. A scan has one last save: taking it back here also closes its name there, and
 * forgets the match an automatic add would need, so a late request of either kind writes nothing.
 */

/** The parts of an inventory row a scan's save sets, and those that show it was touched since. */
export interface SavedRow {
  status: PolishStatus;
  quantity: number;
  updatedAt: string;
  wearCount: number;
  /** Where it lives (#1117); a save that takes a polish out of the archive may put it somewhere else. */
  storagePlaceId?: string | null;
}

export interface LearnedBarcode {
  gtin: string;
  /** What the user's own scan of this code meant before, if anything. */
  previous: { shadeId: string; barcodeType: string | null } | null;
}

export interface SaveUndoRecord {
  shadeId: string;
  /** The row before the save; null when the save made it. */
  before: RowBefore | null;
  after: SavedRow;
  /** The save created the caller's private shade. */
  createdShade: boolean;
  /** The code this save taught; null when it taught none (an earlier save of the scan may have). */
  barcode: LearnedBarcode | null;
  /** An earlier save of the scan already held this polish: it still does after the undo. */
  heldBefore: boolean;
  undoneAt?: string;
  /** The row as the undo left it, when that is not `before`: `takeOneBottle` of a row changed since. */
  undoneAs?: { status: PolishStatus; quantity: number };
}

export type UndoClient = Pick<PoolClient, "query">;

const ROW_COLUMNS = `status, quantity, wear_count AS "wearCount",
       storage_place_id::text AS "storagePlaceId",
       to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS "updatedAt"`;

/** $1 user_id, $2 shade_id. The caller's own row, locked for the surrounding transaction. */
export const SELECT_SAVED_ROW_SQL = `SELECT ${ROW_COLUMNS}
FROM user_inventory_item
WHERE user_id = $1
  AND shade_id = $2
FOR UPDATE`;

/** $1 shade_id, $2 user_id. True for a private shade this very transaction inserted (`now()` is its start). */
export const SHADE_CREATED_NOW_SQL = `SELECT 1
FROM shade
WHERE shade_id = $1
  AND created_by_user_id = $2
  AND status = 'user_submitted'
  AND created_at = now()`;

/** $1 user_id, $2 gtin. */
export const SELECT_LEARNED_BARCODE_SQL = `SELECT shade_id::text AS "shadeId", barcode_type AS "barcodeType"
FROM user_shade_barcode
WHERE user_id = $1
  AND gtin = $2`;

/** $1 capture_session_id, $2 record. */
const STORE_RECORD_SQL = `UPDATE capture_session
SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('saveUndo', $2::jsonb)
WHERE capture_session_id = $1`;

/** $1 user_id, $2 shade_id, $3 capture_session_id, $4 gtin. */
export const FORGET_LEARNED_BARCODE_SQL = `DELETE FROM user_shade_barcode
WHERE user_id = $1
  AND shade_id = $2
  AND capture_session_id = $3
  AND gtin = $4`;

/** $1 user_id, $2 gtin, $3 shade_id, $4 barcode_type. */
export const RESTORE_LEARNED_BARCODE_SQL = `INSERT INTO user_shade_barcode (user_id, gtin, shade_id, barcode_type)
SELECT $1, $2, s.shade_id, $4
FROM shade s
WHERE s.shade_id = $3
ON CONFLICT (user_id, gtin) DO NOTHING`;

/**
 * $1 shade_id, $2 user_id. The caller's private shade goes only while nothing else points at it:
 * nobody's inventory, no mani, saved look or history, no picture, listing or label, and no admin has
 * reviewed it.
 */
export const DELETE_UNUSED_CREATED_SHADE_SQL = `DELETE FROM shade s
WHERE s.shade_id = $1
  AND s.created_by_user_id = $2
  AND s.status = 'user_submitted'
  AND s.review_status IS NULL
  AND s.merged_into_shade_id IS NULL
  ${[
    "user_inventory_item",
    "manicure_polish",
    "inventory_event",
    "user_shade_barcode",
    "shade_alias",
    "sku",
    "swatch",
    "shade_source_product",
    "color_training_sample",
    "bottle_eval_sample",
  ]
    .map((table) => `AND NOT EXISTS (SELECT 1 FROM ${table} r WHERE r.shade_id = s.shade_id)`)
    .join("\n  ")}
  AND NOT EXISTS (SELECT 1 FROM shade m WHERE m.merged_into_shade_id = s.shade_id)
  AND NOT EXISTS (
    SELECT 1 FROM user_look l
    WHERE l.user_id = $2
      AND s.shade_id::text = ANY(string_to_array(split_part(l.look_key, ':', 2), ','))
  )`;

function sameRow(a: SavedRow, b: SavedRow): boolean {
  return (
    a.status === b.status &&
    Number(a.quantity) === Number(b.quantity) &&
    Number(a.wearCount) === Number(b.wearCount) &&
    a.updatedAt === b.updatedAt
  );
}

export function readSaveUndo(metadata: Record<string, unknown> | null | undefined): SaveUndoRecord | null {
  const raw = metadata?.saveUndo as SaveUndoRecord | null | undefined;
  return raw && typeof raw === "object" && typeof raw.shadeId === "string" && raw.after ? raw : null;
}

/** The caller's inventory row for a shade as it is now, locked; null when there is none. */
export async function readSavedRow(client: UndoClient, userId: number, shadeId: number): Promise<SavedRow | null> {
  const { rows } = await client.query<SavedRow>(SELECT_SAVED_ROW_SQL, [userId, shadeId]);
  return rows[0] ?? null;
}

/**
 * Inventory mode's undo of this very scan took one bottle off the polish, and a later save of the scan had
 * counted another ("I bought another"). When nothing else had touched the polish (`held`: the row as it was
 * before that bottle came off), the other one is all there is now: taking it back too leaves what there was
 * before the automatic add. When something had, there are bottles on it that are not this scan's: the record
 * stays as it is, no longer matches the row, and only `takeOneBottle` still works. Runs after the row is
 * written, under the session's lock.
 */
export async function rebaseSaveUndo(
  client: UndoClient,
  input: { session: LockedCaptureSession; userId: number; shadeId: number; held: SavedRow | null }
): Promise<void> {
  const record = readSaveUndo(input.session.metadata);
  if (!record || record.undoneAt || record.shadeId !== String(input.shadeId) || !record.before) return;
  if (!input.held || !sameRow(input.held, record.after)) return;
  const after = await readSavedRow(client, input.userId, input.shadeId);
  if (!after) return;
  const left = Number(record.before.quantity) - 1;
  const before = left > 0 ? { ...record.before, quantity: left } : null;
  await client.query(STORE_RECORD_SQL, [input.session.id, JSON.stringify({ ...record, before, after })]);
}

/** What a scanned code meant to this user before a save teaches it anew. */
export async function readLearnedBarcode(client: UndoClient, userId: number, gtin: string): Promise<LearnedBarcode> {
  const { rows } = await client.query<{ shadeId: string; barcodeType: string | null }>(SELECT_LEARNED_BARCODE_SQL, [
    userId,
    gtin,
  ]);
  return { gtin, previous: rows[0] ?? null };
}

/**
 * Store what a save changed, in its transaction and after its inventory write. `before` is the row
 * read ahead of that write. The same save sent again (its answer was lost) finds its own result:
 * it keeps the first record's `before`, or an undo would restore the save itself.
 */
export async function recordSaveUndo(
  client: UndoClient,
  input: {
    session: LockedCaptureSession;
    userId: number;
    shadeId: number;
    before: SavedRow | null;
    barcode?: LearnedBarcode | null;
  }
): Promise<void> {
  const after = await readSavedRow(client, input.userId, input.shadeId);
  if (!after) return;
  const last = readSaveUndo(input.session.metadata);
  const repeat =
    last !== null &&
    !last.undoneAt &&
    last.shadeId === String(input.shadeId) &&
    input.before !== null &&
    sameRow(input.before, last.after) &&
    last.after.status === after.status &&
    Number(last.after.quantity) === Number(after.quantity);
  const created = repeat
    ? last.createdShade
    : ((await client.query(SHADE_CREATED_NOW_SQL, [input.shadeId, input.userId])).rowCount ?? 0) > 0;
  const record: SaveUndoRecord = {
    shadeId: String(input.shadeId),
    before: repeat
      ? last.before
      : input.before && {
          status: input.before.status,
          quantity: Number(input.before.quantity),
          storagePlaceId: input.before.storagePlaceId ?? null,
        },
    after,
    createdShade: created,
    barcode: repeat ? last.barcode : (input.barcode ?? null),
    heldBefore: repeat
      ? last.heldBefore
      : isScanSaved(input.session) && String(input.session.acceptedEntityId) === String(input.shadeId),
  };
  await client.query(STORE_RECORD_SQL, [input.session.id, JSON.stringify(record)]);
}

export type UndoSaveResult =
  | { kind: "not_found" }
  /** The scan saved nothing that can be taken back. */
  | { kind: "nothing" }
  /** The polish was touched after the save, or (`details`) carries the user's own details: left as it is. */
  | { kind: "changed"; shadeId: string; details?: true }
  | {
      kind: "undone";
      shadeId: string;
      /** The row as it is after the undo; null when it is gone. */
      restored: { status: PolishStatus; quantity: number } | null;
      shadeDeleted: boolean;
      /** This request did it; false for a repeat of an undo that had landed. */
      now: boolean;
    };

/** What the answer says of a row: where it was put back is on the polish. */
const countOf = (row: RowBefore | null) => row && { status: row.status, quantity: row.quantity };

/**
 * The count once one bottle is taken back from a row that was changed after the save counted it: one less
 * than there are now, whatever was set meanwhile. Not compared with the count from before the save: a
 * bottle that went since can be another scan's, taken back first. An owned polish keeps one. Null when this
 * save did not count a bottle on top, or the polish is no longer where it was.
 */
export function oneBottleLess(record: Pick<SaveUndoRecord, "before" | "after">, row: SavedRow | null): number | null {
  const { before, after } = record;
  if (!before || !row || row.status !== after.status || before.status !== after.status) return null;
  if (Number(after.quantity) !== Number(before.quantity) + 1) return null;
  return Math.max(Number(row.quantity) - 1, 1);
}

/**
 * Take back the caller's last save of a scan, inside a transaction. A repeat gets the same answer.
 *
 * `takeOneBottle` ("I didn't buy another"): when the polish was changed since, one bottle still goes
 * (`oneBottleLess`), and everything else on it stays.
 *
 * `pendingSaveId`: a save of the scan the client sent and got no answer to. It may still be on its way, and
 * must not count a bottle after the undo.
 */
export async function undoCaptureSave(
  client: UndoClient,
  input: { userId: number; captureId: string; takeOneBottle?: boolean; pendingSaveId?: string }
): Promise<UndoSaveResult> {
  const { userId } = input;
  const session = await lockCaptureSession(client, input);
  if (!session) return { kind: "not_found" };
  if (input.pendingSaveId) await refuseReviewSave(client, input, input.pendingSaveId);
  const record = readSaveUndo(session.metadata);
  if (!record) return { kind: "nothing" };
  const { shadeId } = record;
  let { before } = record;
  if (record.undoneAt) {
    const { rowCount } = await client.query(`SELECT 1 FROM shade WHERE shade_id = $1`, [shadeId]);
    return { kind: "undone", shadeId, restored: countOf(record.undoneAs ?? before), shadeDeleted: !rowCount, now: false };
  }

  // The shade before the inventory row, as an edit of the shade locks them.
  if (record.createdShade) await client.query(`SELECT 1 FROM shade WHERE shade_id = $1 FOR UPDATE`, [shadeId]);
  const row = await readSavedRow(client, userId, Number(shadeId));
  if (!row || !sameRow(row, record.after)) {
    const quantity = input.takeOneBottle ? oneBottleLess(record, row) : null;
    if (!row || quantity === null) return { kind: "changed", shadeId };
    before = { status: row.status, quantity };
  }
  if (!before) {
    // In a statement of its own, after the lock: it sees a photo that was being saved meanwhile.
    const { rows } = await client.query<{ bare: boolean }>(
      `SELECT (${ROW_BARE_SQL}) AS bare FROM user_inventory_item ui WHERE ui.user_id = $1 AND ui.shade_id = $2`,
      [userId, shadeId]
    );
    if (!rows[0]?.bare) return { kind: "changed", shadeId, details: true };
  }

  if (before) {
    await restoreRow(client, userId, { column: "shade_id", id: shadeId }, before);
  } else {
    await client.query(`DELETE FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [userId, shadeId]);
  }

  // "I didn't buy another" is still about this polish, so what its code means stays learned.
  const barcode = input.takeOneBottle ? null : record.barcode;
  const forgotten = barcode && (await client.query(FORGET_LEARNED_BARCODE_SQL, [userId, shadeId, session.id, barcode.gtin]));
  if (forgotten?.rowCount && barcode?.previous) {
    await client.query(RESTORE_LEARNED_BARCODE_SQL, [
      userId,
      barcode.gtin,
      barcode.previous.shadeId,
      barcode.previous.barcodeType,
    ]);
  }

  const shadeDeleted =
    record.createdShade &&
    ((await client.query(DELETE_UNUSED_CREATED_SHADE_SQL, [shadeId, userId])).rowCount ?? 0) > 0;

  const undone: SaveUndoRecord = {
    ...record,
    undoneAt: new Date().toISOString(),
    ...(before !== record.before && before ? { undoneAs: before } : {}),
  };
  await client.query(STORE_RECORD_SQL, [session.id, JSON.stringify(undone)]);
  await closeReviewSave(client, input);
  await client.query(`UPDATE capture_session SET matched_shade_id = NULL WHERE capture_session_id = $1 AND user_id = $2`, [
    session.id,
    userId,
  ]);
  if (!record.heldBefore) {
    // The scan holds no polish now: a later save of it must not be answered with this one.
    await client.query(
      `UPDATE capture_session
       SET accepted_entity_type = NULL, accepted_entity_id = NULL, updated_at = now()
       WHERE capture_session_id = $1 AND user_id = $2`,
      [session.id, userId]
    );
  }
  return { kind: "undone", shadeId, restored: countOf(before), shadeDeleted, now: true };
}
