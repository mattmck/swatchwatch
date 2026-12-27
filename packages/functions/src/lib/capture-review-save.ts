import type { PoolClient } from "pg";
import type { CaptureTakeBackResponse, PolishStatus } from "swatchwatch-shared";
import { CaptureSessionNotFoundError, lockCaptureSession } from "./capture-session";

/**
 * A save of the review pass (#533) that can be taken back exactly: when its answer is lost, the user
 * may answer the bottle differently, and only the server knows whether it had landed and whether the
 * polish is still as it left it.
 *
 * `PUT /api/polishes/{id}` with `captureId` and `saveId` keeps, on the session, the row it wrote and
 * what that row was before. `takeBackReviewSave` restores it only while the row is unchanged.
 * Everything runs on the session locked by `lockCaptureSession`.
 */
interface ReviewSave {
  id: string;
  inventoryItemId: string;
  /** The row's `updated_at` as this save set it (Postgres's own text, microseconds included). */
  savedAt: string;
  /** Null: the save put the polish on the list. */
  before: { status: PolishStatus; quantity: number } | null;
}

/** What `capture_session.review_save` holds. `refused`: a save given up before it arrived. */
type StoredReviewSave = ReviewSave | { refused: string };

export class ReviewSaveRefusedError extends Error {
  constructor() {
    super("That save was taken back");
    this.name = "ReviewSaveRefusedError";
  }
}

const SELECT_REVIEW_SAVE_SQL = `SELECT review_save AS "reviewSave" FROM capture_session
WHERE capture_uuid = $1::uuid AND user_id = $2`;

const STORE_REVIEW_SAVE_SQL = `UPDATE capture_session SET review_save = $3::jsonb
WHERE capture_uuid = $1::uuid AND user_id = $2`;

async function readReviewSave(client: PoolClient, captureId: string, userId: number): Promise<StoredReviewSave | null> {
  const { rows } = await client.query<{ reviewSave: StoredReviewSave | null }>(SELECT_REVIEW_SAVE_SQL, [captureId, userId]);
  return rows[0]?.reviewSave ?? null;
}

/** Before the row is written. `repeat`: this very save landed before, so there is nothing to write. */
export async function prepareReviewSave(
  client: PoolClient,
  input: { userId: number; captureId: string; saveId: string; shadeId: number }
): Promise<{ repeat: true } | { repeat: false; before: ReviewSave["before"] }> {
  const stored = await readReviewSave(client, input.captureId, input.userId);
  if (stored && "refused" in stored && stored.refused === input.saveId) throw new ReviewSaveRefusedError();
  if (stored && "id" in stored && stored.id === input.saveId) return { repeat: true };
  const { rows } = await client.query<{ status: PolishStatus; quantity: number }>(
    `SELECT status, quantity FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`,
    [input.userId, input.shadeId]
  );
  return { repeat: false, before: rows[0] ?? null };
}

/** After the row is written, in the same transaction. */
export async function recordReviewSave(
  client: PoolClient,
  input: { userId: number; captureId: string; saveId: string; inventoryItemId: string; before: ReviewSave["before"] }
): Promise<void> {
  const { userId, captureId, saveId, inventoryItemId, before } = input;
  const { rows } = await client.query<{ savedAt: string }>(
    `SELECT updated_at::text AS "savedAt" FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`,
    [inventoryItemId, userId]
  );
  const save: ReviewSave = { id: saveId, inventoryItemId, savedAt: rows[0].savedAt, before };
  await client.query(STORE_REVIEW_SAVE_SQL, [captureId, userId, JSON.stringify(save)]);
}

/**
 * Whether a row is still as one save left it, and carries nothing of the user's own that deleting it
 * would lose. $1 inventory_item_id, $2 user_id, $3 the `updated_at` that save set. Run it on a row
 * locked by an earlier statement (`LOCK_ROW_SQL`): only then does it see a photo attached meanwhile.
 */
export const ROW_UNTOUCHED_SQL = `SELECT (ui.updated_at = $3::timestamptz
        AND ui.rating IS NULL AND ui.notes IS NULL AND ui.purchase_price IS NULL AND ui.purchase_date IS NULL
        AND ui.size_display IS NULL AND COALESCE(cardinality(ui.tags), 0) = 0
        AND NOT EXISTS (SELECT 1 FROM inventory_nail_photo p WHERE p.inventory_item_id = ui.inventory_item_id)) AS bare,
       (ui.updated_at = $3::timestamptz) AS unchanged
FROM user_inventory_item ui
WHERE ui.inventory_item_id = $1::bigint
  AND ui.user_id = $2`;

/** $1 inventory_item_id, $2 user_id. A nail photo being saved locks the row too. */
export const LOCK_ROW_SQL = `SELECT shade_id::text AS "shadeId", status, quantity
FROM user_inventory_item
WHERE inventory_item_id = $1::bigint
  AND user_id = $2
FOR UPDATE`;

/**
 * Run in a transaction. A row this save inserted is deleted only while it is bare; one that was there
 * before gets its status and count back only while nothing else has changed it. `shadeId`: the polish
 * whose row changed, for the caches.
 *
 * The scan's ending goes back to `dismissed`: nothing of it was saved, and a later answer can still
 * be recorded (`added` is stronger).
 */
export async function takeBackReviewSave(
  client: PoolClient,
  input: { userId: number; captureId: string; saveId: string }
): Promise<{ response: CaptureTakeBackResponse; shadeId: number | null }> {
  const { userId, captureId, saveId } = input;
  if (!(await lockCaptureSession(client, { userId, captureId }))) throw new CaptureSessionNotFoundError();
  const stored = await readReviewSave(client, captureId, userId);
  const refuse = () => client.query(STORE_REVIEW_SAVE_SQL, [captureId, userId, JSON.stringify({ refused: saveId })]);
  if (!stored || !("id" in stored) || stored.id !== saveId) {
    // It may still be on its way: from now on it is refused.
    await refuse();
    return { response: { captureId, result: "nothing" }, shadeId: null };
  }
  const locked = await client.query<{ shadeId: string }>(LOCK_ROW_SQL, [stored.inventoryItemId, userId]);
  if (!locked.rows[0]) {
    // Taken off the list since: there is nothing of this save left.
    await refuse();
    return { response: { captureId, result: "restored" }, shadeId: null };
  }
  const { rows } = await client.query<{ bare: boolean; unchanged: boolean }>(ROW_UNTOUCHED_SQL, [
    stored.inventoryItemId,
    userId,
    stored.savedAt,
  ]);
  const { before } = stored;
  if (!(before ? rows[0].unchanged : rows[0].bare)) return { response: { captureId, result: "kept" }, shadeId: null };
  await client.query(
    before
      ? `UPDATE user_inventory_item SET status = $3, quantity = $4, updated_at = now()
         WHERE inventory_item_id = $1::bigint AND user_id = $2`
      : `DELETE FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`,
    [stored.inventoryItemId, userId, ...(before ? [before.status, before.quantity] : [])]
  );
  await refuse();
  await client.query(
    `UPDATE capture_session
     SET outcome = 'dismissed', ended_at = now(), accepted_entity_type = NULL, accepted_entity_id = NULL
     WHERE capture_uuid = $1::uuid AND user_id = $2 AND status <> 'matched' AND outcome IN ('added', 'wishlisted')`,
    [captureId, userId]
  );
  return { response: { captureId, result: "restored" }, shadeId: Number(locked.rows[0].shadeId) };
}
