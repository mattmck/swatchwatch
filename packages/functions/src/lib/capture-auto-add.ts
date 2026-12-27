import type { PoolClient } from "pg";
import type { CaptureAutoAddResponse, CaptureAutoAddUndoResponse, PolishStatus } from "swatchwatch-shared";
import type { EndedCaptureSession } from "./capture-failure";
import {
  CaptureSessionNotFoundError,
  CaptureSessionStateError,
  isScanSaved,
  lockCaptureSession,
  RECORD_ADDED_SHADE_SQL,
  recordCaptureOutcome,
} from "./capture-session";
import { recomputeWearStats } from "./manicure";

/**
 * Inventory mode's add without a tap, and taking it back (#533).
 *
 * The add only ever inserts: nobody tapped, so a row the caller already has (owned, on the wishlist,
 * used up) is never touched and the answer says what it is. That is also what makes the undo exact:
 * it removes the row the add made. Both run on the session locked by `lockCaptureSession`, so a
 * repeat, a tapped save of the same scan and an undo that overtakes its add all see one another.
 */

/** $1 capture_uuid, $2 user_id. Read under the session lock. */
export const SELECT_AUTO_ADD_SQL = `SELECT auto_added_at AS "addedAt",
       auto_add_inventory_item_id::text AS "inventoryItemId",
       auto_add_undone_at AS "undoneAt"
FROM capture_session
WHERE capture_uuid = $1::uuid
  AND user_id = $2`;

/** $1 user_id, $2 shade_id. No row back: the caller already has one. */
export const INSERT_AUTO_ADDED_SQL = `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status)
VALUES ($1, $2, 1, 'owned')
ON CONFLICT (user_id, shade_id) WHERE shade_id IS NOT NULL DO NOTHING
RETURNING inventory_item_id::text AS "inventoryItemId"`;

/** $1 capture_uuid, $2 user_id, $3 inventory_item_id. */
export const MARK_AUTO_ADDED_SQL = `UPDATE capture_session
SET auto_added_at = now(),
    auto_add_inventory_item_id = $3
WHERE capture_uuid = $1::uuid
  AND user_id = $2`;

/** $1 capture_uuid, $2 user_id. */
export const MARK_AUTO_ADD_UNDONE_SQL = `UPDATE capture_session
SET auto_add_undone_at = now()
WHERE capture_uuid = $1::uuid
  AND user_id = $2
  AND auto_add_undone_at IS NULL`;

/**
 * $1 inventory_item_id, $2 user_id, $3 capture_uuid. The add stamps the row and the session with one
 * `now()`, and every later change of the row moves its `updated_at` on.
 */
export const SELECT_ADDED_ROW_SQL = `SELECT ui.shade_id::text AS "shadeId", ui.status, ui.quantity,
       (ui.updated_at = cs.auto_added_at
        AND NOT EXISTS (SELECT 1 FROM inventory_nail_photo p WHERE p.inventory_item_id = ui.inventory_item_id)) AS untouched
FROM user_inventory_item ui
JOIN capture_session cs ON cs.capture_uuid = $3::uuid AND cs.user_id = ui.user_id
WHERE ui.inventory_item_id = $1::bigint
  AND ui.user_id = $2
FOR UPDATE OF ui`;

interface AutoAddState {
  addedAt: Date | null;
  inventoryItemId: string | null;
  undoneAt: Date | null;
}

async function lockAutoAdd(client: PoolClient, input: { userId: number; captureId: string }) {
  const session = await lockCaptureSession(client, input);
  if (!session) throw new CaptureSessionNotFoundError();
  const { rows } = await client.query<AutoAddState>(SELECT_AUTO_ADD_SQL, [input.captureId, input.userId]);
  return { session, autoAdd: rows[0] ?? { addedAt: null, inventoryItemId: null, undoneAt: null } };
}

/** Run in a transaction; `shadeId` must be visible to the caller. */
export async function autoAddScan(
  client: PoolClient,
  input: { userId: number; captureId: string; shadeId: number }
): Promise<{ response: CaptureAutoAddResponse; ended: EndedCaptureSession | null }> {
  const { userId, captureId, shadeId } = input;
  const { session, autoAdd } = await lockAutoAdd(client, input);
  if (session.status === "cancelled") throw new CaptureSessionStateError();
  if (autoAdd.undoneAt) return { response: { captureId, result: "undone" }, ended: null };
  if (autoAdd.addedAt) return { response: { captureId, result: "added", status: "owned" }, ended: null };

  // One scan saves one bottle (#648): a tapped save of this scan got there first.
  if (!isScanSaved(session)) {
    const inserted = await client.query<{ inventoryItemId: string }>(INSERT_AUTO_ADDED_SQL, [userId, shadeId]);
    const row = inserted.rows[0];
    if (row) {
      await recomputeWearStats(client, userId, [shadeId], { fillTriedAt: false });
      await client.query(MARK_AUTO_ADDED_SQL, [captureId, userId, row.inventoryItemId]);
      const recorded = await recordCaptureOutcome(client, { userId, captureId, outcome: "added" });
      await client.query(RECORD_ADDED_SHADE_SQL, [captureId, userId, shadeId]);
      return {
        response: { captureId, result: "added", status: "owned", quantity: 1 },
        ended: recorded?.ended ?? null,
      };
    }
  }
  const existing = await client.query<{ status: PolishStatus; quantity: number }>(
    `SELECT status, quantity FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`,
    [userId, shadeId]
  );
  return { response: { captureId, result: "exists", ...existing.rows[0] }, ended: null };
}

/**
 * Run in a transaction. `shadeId` is the polish whose row changed, for the caches; null when none did.
 * A row changed since (rated, worn, moved, photographed) is the user's now and is not deleted.
 */
export async function undoAutoAdd(
  client: PoolClient,
  input: { userId: number; captureId: string }
): Promise<{ response: CaptureAutoAddUndoResponse; shadeId: number | null }> {
  const { userId, captureId } = input;
  const { autoAdd } = await lockAutoAdd(client, input);
  const nothing = { response: { captureId, result: "nothing" as const }, shadeId: null };
  if (autoAdd.undoneAt) {
    if (!autoAdd.addedAt) return nothing;
    // A repeat: the first request made the change, so this one only says how it left the polish.
    const left = await client.query<{ quantity: number }>(
      `SELECT quantity FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`,
      [autoAdd.inventoryItemId, userId]
    );
    const quantity = left.rows[0]?.quantity;
    return {
      response: { captureId, ...(quantity === undefined ? { result: "removed" } : { result: "one_less", quantity }) },
      shadeId: null,
    };
  }
  if (!autoAdd.addedAt) {
    // The add may still be on its way: from now on it is refused.
    await client.query(MARK_AUTO_ADD_UNDONE_SQL, [captureId, userId]);
    return nothing;
  }
  const { rows } = await client.query<{ shadeId: string; status: PolishStatus; quantity: number; untouched: boolean }>(
    SELECT_ADDED_ROW_SQL,
    [autoAdd.inventoryItemId, userId, captureId]
  );
  const row = rows[0];
  if (row && !row.untouched && !(row.status === "owned" && row.quantity > 1)) {
    return { response: { captureId, result: "kept", quantity: row.quantity }, shadeId: null };
  }
  await client.query(MARK_AUTO_ADD_UNDONE_SQL, [captureId, userId]);
  if (!row) return { response: { captureId, result: "removed" }, shadeId: null };
  if (row.untouched) {
    await client.query(`DELETE FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`, [
      autoAdd.inventoryItemId,
      userId,
    ]);
    return { response: { captureId, result: "removed" }, shadeId: Number(row.shadeId) };
  }
  await client.query(
    `UPDATE user_inventory_item SET quantity = quantity - 1, updated_at = now()
     WHERE inventory_item_id = $1::bigint AND user_id = $2`,
    [autoAdd.inventoryItemId, userId]
  );
  return { response: { captureId, result: "one_less", quantity: row.quantity - 1 }, shadeId: Number(row.shadeId) };
}
