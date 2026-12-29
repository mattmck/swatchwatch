import type { PoolClient } from "pg";
import type {
  CaptureAutoAddRefusedCode,
  CaptureAutoAddResponse,
  CaptureAutoAddUndoResponse,
  CaptureCheckResponse,
  PolishStatus,
} from "swatchwatch-shared";
import type { EndedCaptureSession } from "./capture-failure";
import { LOCK_ROW_SQL, ROW_UNTOUCHED_SQL } from "./capture-review-save";
import { readSavedRow, rebaseSaveUndo } from "./capture-undo";
import {
  CaptureSessionNotFoundError,
  CaptureSessionStateError,
  findSavedShade,
  isScanSaved,
  lockCaptureSession,
  RECORD_ADDED_SHADE_SQL,
  recordCaptureOutcome,
} from "./capture-session";
import { query } from "./db";
import { recomputeWearStats } from "./manicure";
import { assertOwnPlace, OWN_PLACE_SQL } from "./storage-places";

/**
 * Inventory mode's add without a tap, and taking it back (#533).
 *
 * Nobody tapped, so the server does not take the client's word: only the shade that the session's
 * last check matched with confidence can be added (`rememberConfidentMatch`). The add only ever
 * inserts: a row the caller already has (owned, on the wishlist, used up) is never touched and the
 * answer says what it is. That is also what makes the undo exact: it removes the row the add made.
 * Both run on the session locked by `lockCaptureSession`, so a repeat, a tapped save of the same scan
 * and an undo that overtakes its add all see one another.
 */

export class AutoAddRefusedError extends Error {
  constructor(readonly code: CaptureAutoAddRefusedCode) {
    super(code === "no_confident_match" ? "That is not what this scan matched" : "That polish can't be added");
    this.name = "AutoAddRefusedError";
  }
}

/** The feature is off for the caller. A repeat of an add from before is still answered. */
export class AutoAddOffError extends Error {
  constructor() {
    super("Inventory mode is not available");
    this.name = "AutoAddOffError";
  }
}

/** $1 capture_uuid, $2 user_id, $3 shade_id or null. An add already made keeps the match it was made for. */
export const REMEMBER_MATCH_SQL = `UPDATE capture_session
SET matched_shade_id = $3::bigint
WHERE capture_uuid = $1::uuid
  AND user_id = $2
  AND matched_shade_id IS DISTINCT FROM $3::bigint
  AND auto_added_at IS NULL`;

/** The shade of a confident single match; null for a question, no match, a product without a shade, or a brand that disagrees. */
export function confidentMatchShade(check: Pick<CaptureCheckResponse, "outcome" | "match" | "brandConflict">): string | null {
  return check.outcome === "matched" && !check.brandConflict ? (check.match?.shadeId ?? null) : null;
}

export async function rememberConfidentMatch(input: {
  userId: number;
  captureId: string;
  response: CaptureCheckResponse;
}): Promise<void> {
  await query(REMEMBER_MATCH_SQL, [input.captureId, input.userId, confidentMatchShade(input.response)]);
}

/** $1 capture_uuid, $2 user_id. Read under the session lock. */
export const SELECT_AUTO_ADD_SQL = `SELECT matched_shade_id::text AS "matchedShadeId",
       auto_added_at::text AS "addedAt",
       auto_add_inventory_item_id::text AS "inventoryItemId",
       auto_add_undone_at AS "undoneAt"
FROM capture_session
WHERE capture_uuid = $1::uuid
  AND user_id = $2`;

/** $1 shade_id, $2 user_id. A polish the catalog shows, or the caller's own; never an accessory. */
export const SELECT_ADDABLE_SHADE_SQL = `SELECT 1
FROM shade
WHERE shade_id = $1
  AND merged_into_shade_id IS NULL
  AND product_category <> 'accessory'
  AND (status = 'active' OR (status = 'user_submitted' AND created_by_user_id = $2))`;

/**
 * $1 user_id, $2 shade_id, $3 storage_place_id or null. No row back: the caller already has one. The place goes
 * in with the insert: a second write would be one the undo takes for the user's own.
 */
export const INSERT_AUTO_ADDED_SQL = `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, storage_place_id)
VALUES ($1, $2, 1, 'owned', ${OWN_PLACE_SQL("$1", "$3")})
ON CONFLICT (user_id, shade_id) WHERE shade_id IS NOT NULL DO NOTHING
RETURNING inventory_item_id::text AS "inventoryItemId"`;

/** $1 capture_uuid, $2 user_id, $3 inventory_item_id. `now()` is also the new row's `updated_at`. */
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
  AND auto_added_at IS NOT NULL
  AND auto_add_undone_at IS NULL`;

interface AutoAddState {
  matchedShadeId: string | null;
  addedAt: string | null;
  inventoryItemId: string | null;
  undoneAt: Date | null;
}

async function lockAutoAdd(client: PoolClient, input: { userId: number; captureId: string }) {
  const session = await lockCaptureSession(client, input);
  if (!session) throw new CaptureSessionNotFoundError();
  const { rows } = await client.query<AutoAddState>(SELECT_AUTO_ADD_SQL, [input.captureId, input.userId]);
  return { session, autoAdd: rows[0] };
}

/** Run in a transaction. `available`: the caller has the feature. */
export async function autoAddScan(
  client: PoolClient,
  input: { userId: number; captureId: string; shadeId: number; available: boolean; storagePlaceId?: number | null }
): Promise<{ response: CaptureAutoAddResponse; ended: EndedCaptureSession | null }> {
  const { userId, captureId, shadeId } = input;
  const { session, autoAdd } = await lockAutoAdd(client, input);
  if (session.status === "cancelled") throw new CaptureSessionStateError();
  if (autoAdd.undoneAt) return { response: { captureId, result: "undone" }, ended: null };
  const isTheMatch = autoAdd.matchedShadeId !== null && Number(autoAdd.matchedShadeId) === shadeId;
  if (autoAdd.addedAt && isTheMatch) return { response: { captureId, result: "added", status: "owned" }, ended: null };
  if (!input.available) throw new AutoAddOffError();
  if (!isTheMatch) throw new AutoAddRefusedError("no_confident_match");
  if ((await client.query(SELECT_ADDABLE_SHADE_SQL, [shadeId, userId])).rows.length === 0) {
    throw new AutoAddRefusedError("shade_not_addable");
  }

  // One scan saves one bottle (#648): a tapped save of this scan got there first.
  if (!isScanSaved(session)) {
    await assertOwnPlace(client, userId, input.storagePlaceId);
    const inserted = await client.query<{ inventoryItemId: string }>(INSERT_AUTO_ADDED_SQL, [
      userId,
      shadeId,
      input.storagePlaceId ?? null,
    ]);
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
 * A row that is not as the add left it is the user's now and is not deleted.
 */
export async function undoAutoAdd(
  client: PoolClient,
  input: { userId: number; captureId: string }
): Promise<{ response: CaptureAutoAddUndoResponse; shadeId: number | null }> {
  const { userId, captureId } = input;
  const { session, autoAdd } = await lockAutoAdd(client, input);
  const answer = (result: CaptureAutoAddUndoResponse["result"], quantity?: number, shadeId: number | null = null) => ({
    response: { captureId, result, ...(quantity === undefined ? {} : { quantity }) },
    shadeId,
  });
  if (!autoAdd.addedAt) {
    // The add may still be on its way: without the match it is refused.
    await client.query(REMEMBER_MATCH_SQL, [captureId, userId, null]);
    return answer("nothing");
  }

  // The row first, in a statement of its own: the check below then sees a nail photo that was being
  // saved while this waited (a photo's save locks the row too).
  const { rows } = await client.query<{ shadeId: string; status: PolishStatus; quantity: number }>(LOCK_ROW_SQL, [
    autoAdd.inventoryItemId,
    userId,
  ]);
  const row = rows[0];
  if (!row) {
    // Removed since. When it is on the list again, that is a row of the user's own.
    if ((await findSavedShade(client, session, userId)) !== null) return answer("kept");
    await client.query(MARK_AUTO_ADD_UNDONE_SQL, [captureId, userId]);
    return answer("removed");
  }
  // A repeat: the first request made the change, so this one only says how it left the polish.
  if (autoAdd.undoneAt) return answer("one_less", row.quantity);

  const checked = await client.query<{ bare: boolean }>(ROW_UNTOUCHED_SQL, [
    autoAdd.inventoryItemId,
    userId,
    autoAdd.addedAt,
  ]);
  if (checked.rows[0].bare) {
    await client.query(MARK_AUTO_ADD_UNDONE_SQL, [captureId, userId]);
    await client.query(`DELETE FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`, [
      autoAdd.inventoryItemId,
      userId,
    ]);
    return answer("removed", undefined, Number(row.shadeId));
  }
  if (row.status === "owned" && row.quantity > 1) {
    const shadeId = Number(row.shadeId);
    const held = await readSavedRow(client, userId, shadeId);
    await client.query(MARK_AUTO_ADD_UNDONE_SQL, [captureId, userId]);
    await client.query(
      `UPDATE user_inventory_item SET quantity = quantity - 1, updated_at = now()
       WHERE inventory_item_id = $1::bigint AND user_id = $2`,
      [autoAdd.inventoryItemId, userId]
    );
    await rebaseSaveUndo(client, { session, userId, shadeId, held });
    return answer("one_less", row.quantity - 1, shadeId);
  }
  return answer("kept", row.quantity);
}
