import type { PoolClient } from "pg";
import type { CaptureTakeBackResponse, PolishStatus } from "swatchwatch-shared";
import { CaptureSessionNotFoundError, lockCaptureSession } from "./capture-session";
import { OWN_PLACE_SQL } from "./storage-places";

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
  shadeId: number;
  inventoryItemId: string;
  /** The row's `updated_at` as this save set it (Postgres's own text, microseconds included). */
  savedAt: string;
  /**
   * The row before it; null: this save put the polish on the list. `unknown`: there was no row to
   * read, and another request added one before this save wrote, so there is nothing safe to restore.
   */
  before: RowBefore | null | "unknown";
}

/** What a save changes on a row, as it was. `storagePlaceId` is missing in a record from before #1117. */
export interface RowBefore {
  status: PolishStatus;
  quantity: number;
  storagePlaceId?: string | null;
}

/**
 * Puts the caller's row back as it was before a save. A place deleted since stays gone; when the record does not
 * know the place, the row keeps the one it has.
 */
export async function restoreRow(
  client: Pick<PoolClient, "query">,
  userId: number,
  key: { column: "inventory_item_id" | "shade_id"; id: string },
  before: RowBefore
): Promise<void> {
  const place = before.storagePlaceId === undefined ? "" : `storage_place_id = ${OWN_PLACE_SQL("$1", "$5")}, `;
  await client.query(
    `UPDATE user_inventory_item SET status = $3, quantity = $4, ${place}updated_at = now()
     WHERE user_id = $1 AND ${key.column} = $2::bigint`,
    [userId, key.id, before.status, before.quantity, ...(place ? [before.storagePlaceId] : [])]
  );
}

/**
 * What `capture_session.review_save` holds. `closed`: names that may not write any more, newest last:
 * saves given up before they arrived, and saves a later one followed. A request that was stalled can
 * arrive after either, and would write over what came next.
 */
interface StoredReviewSaves {
  last: ReviewSave | null;
  closed: string[];
}

/** More answers than one bottle ever gets. */
const MAX_CLOSED = 20;

export class ReviewSaveRefusedError extends Error {
  constructor() {
    super("That save was taken back");
    this.name = "ReviewSaveRefusedError";
  }
}

async function readReviewSaves(client: Pick<PoolClient, "query">, captureId: string, userId: number): Promise<StoredReviewSaves> {
  const { rows } = await client.query<{ reviewSave: StoredReviewSaves | null }>(
    `SELECT review_save AS "reviewSave" FROM capture_session WHERE capture_uuid = $1::uuid AND user_id = $2`,
    [captureId, userId]
  );
  return rows[0]?.reviewSave ?? { last: null, closed: [] };
}

async function storeReviewSaves(
  client: Pick<PoolClient, "query">,
  captureId: string,
  userId: number,
  last: ReviewSave | null,
  closed: readonly string[]
): Promise<void> {
  const stored: StoredReviewSaves = { last, closed: [...new Set(closed)].slice(-MAX_CLOSED) };
  await client.query(
    `UPDATE capture_session SET review_save = $3::jsonb WHERE capture_uuid = $1::uuid AND user_id = $2`,
    [captureId, userId, JSON.stringify(stored)]
  );
}

/** Before the row is written. `repeat`: this very save landed before, so there is nothing to write. */
export async function prepareReviewSave(
  client: PoolClient,
  input: { userId: number; captureId: string; saveId: string; shadeId: number }
): Promise<{ repeat: true } | { repeat: false; before: RowBefore | null }> {
  const { last, closed } = await readReviewSaves(client, input.captureId, input.userId);
  if (closed.includes(input.saveId)) throw new ReviewSaveRefusedError();
  if (last?.id === input.saveId) return { repeat: true };
  // Locks the row when there is one. When there is none, another request can still add it before this
  // save writes: `recordReviewSave` learns that from `inserted`.
  const { rows } = await client.query<RowBefore>(
    `SELECT status, quantity, storage_place_id::text AS "storagePlaceId"
     FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`,
    [input.userId, input.shadeId]
  );
  return { repeat: false, before: rows[0] ?? null };
}

/** After the row is written, in the same transaction. `inserted`: the write made the row. */
export async function recordReviewSave(
  client: PoolClient,
  input: {
    userId: number;
    captureId: string;
    saveId: string;
    shadeId: number;
    inventoryItemId: string;
    before: RowBefore | null;
    inserted: boolean;
  }
): Promise<void> {
  const { userId, captureId, saveId, shadeId, inventoryItemId, before, inserted } = input;
  const { rows } = await client.query<{ savedAt: string }>(
    `SELECT updated_at::text AS "savedAt" FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`,
    [inventoryItemId, userId]
  );
  const { last, closed } = await readReviewSaves(client, captureId, userId);
  const save: ReviewSave = {
    id: saveId,
    shadeId,
    inventoryItemId,
    savedAt: rows[0].savedAt,
    before: before === null && !inserted ? "unknown" : before,
  };
  await storeReviewSaves(client, captureId, userId, save, last ? [...closed, last.id] : closed);
}

/**
 * Row `ui` carries nothing of the user's own that deleting it would lose. Every undo that deletes a row asks this.
 * Its place is no reason (#1117): the save put it there, and one moved by hand since has another `updated_at`.
 */
export const ROW_BARE_SQL = `ui.rating IS NULL AND ui.notes IS NULL AND ui.purchase_price IS NULL AND ui.purchase_date IS NULL
        AND ui.size_display IS NULL AND COALESCE(cardinality(ui.tags), 0) = 0
        AND NOT EXISTS (SELECT 1 FROM inventory_nail_photo p WHERE p.inventory_item_id = ui.inventory_item_id)`;

/**
 * Whether a row is still as one save left it, and carries nothing of the user's own that deleting it
 * would lose. $1 inventory_item_id, $2 user_id, $3 the `updated_at` that save set. Run it on a row
 * locked by an earlier statement (`LOCK_ROW_SQL`): only then does it see a photo attached meanwhile.
 */
export const ROW_UNTOUCHED_SQL = `SELECT (ui.updated_at = $3::timestamptz
        AND ${ROW_BARE_SQL}) AS bare,
       (ui.updated_at = $3::timestamptz) AS unchanged
FROM user_inventory_item ui
WHERE ui.inventory_item_id = $1::bigint
  AND ui.user_id = $2`;

/** The scan's save was undone another way (`undoCaptureSave`): its name writes nothing any more. */
export async function closeReviewSave(
  client: Pick<PoolClient, "query">,
  input: { userId: number; captureId: string }
): Promise<void> {
  const { last, closed } = await readReviewSaves(client, input.captureId, input.userId);
  if (last) await storeReviewSaves(client, input.captureId, input.userId, null, [...closed, last.id]);
}

/** A save that may still be on its way writes nothing when it arrives. One that landed is the caller's to take back. */
export async function refuseReviewSave(
  client: Pick<PoolClient, "query">,
  input: { userId: number; captureId: string },
  saveId: string
): Promise<void> {
  const { last, closed } = await readReviewSaves(client, input.captureId, input.userId);
  if (last?.id !== saveId) await storeReviewSaves(client, input.captureId, input.userId, last, [...closed, saveId]);
}

/** $1 inventory_item_id, $2 user_id. A nail photo being saved locks the row too. */
export const LOCK_ROW_SQL = `SELECT shade_id::text AS "shadeId", status, quantity
FROM user_inventory_item
WHERE inventory_item_id = $1::bigint
  AND user_id = $2
FOR UPDATE`;

/** $1 user_id, $2 shade_id. The polish is on the list in another row; a shade an admin merged counts as its target. */
export const SHADE_ON_LIST_SQL = `SELECT 1
FROM shade s
JOIN user_inventory_item ui ON ui.shade_id = COALESCE(s.merged_into_shade_id, s.shade_id)
WHERE ui.user_id = $1
  AND s.shade_id = $2`;

/**
 * Run in a transaction. A row this save inserted is deleted only while it is bare; one that was there
 * before gets its status and count back only while nothing else has changed it. When the row is gone,
 * the polish can still be on the list (folded into another row by a merge, or added again): that is
 * `kept`. `shadeId`: the polish whose row changed, for the caches.
 *
 * The scan's ending goes back to `dismissed`: nothing of it was saved, and a later answer can still
 * be recorded (`added` is stronger). The record `undoCaptureSave` reads goes too: there is one save, and
 * it is taken back once.
 */
export async function takeBackReviewSave(
  client: PoolClient,
  input: { userId: number; captureId: string; saveId: string }
): Promise<{ response: CaptureTakeBackResponse; shadeId: number | null }> {
  const { userId, captureId, saveId } = input;
  if (!(await lockCaptureSession(client, { userId, captureId }))) throw new CaptureSessionNotFoundError();
  const { last, closed } = await readReviewSaves(client, captureId, userId);
  const answer = (result: CaptureTakeBackResponse["result"], shadeId: number | null = null) => ({
    response: { captureId, result },
    shadeId,
  });
  if (last?.id !== saveId) {
    // It may still be on its way: from now on it is refused, also after the next save.
    await storeReviewSaves(client, captureId, userId, last, [...closed, saveId]);
    return answer("nothing");
  }
  const close = () => storeReviewSaves(client, captureId, userId, null, [...closed, saveId]);
  const locked = await client.query<{ shadeId: string }>(LOCK_ROW_SQL, [last.inventoryItemId, userId]);
  if (!locked.rows[0]) {
    if ((await client.query(SHADE_ON_LIST_SQL, [userId, last.shadeId])).rows.length > 0) return answer("kept");
    await close();
    return answer("restored");
  }
  const { before } = last;
  const { rows } = await client.query<{ bare: boolean; unchanged: boolean }>(ROW_UNTOUCHED_SQL, [
    last.inventoryItemId,
    userId,
    last.savedAt,
  ]);
  if (before === "unknown" || !(before ? rows[0].unchanged : rows[0].bare)) return answer("kept");
  if (before) {
    await restoreRow(client, userId, { column: "inventory_item_id", id: last.inventoryItemId }, before);
  } else {
    await client.query(`DELETE FROM user_inventory_item WHERE inventory_item_id = $1::bigint AND user_id = $2`, [
      last.inventoryItemId,
      userId,
    ]);
  }
  await close();
  await client.query(
    `UPDATE capture_session SET metadata = metadata - 'saveUndo' WHERE capture_uuid = $1::uuid AND user_id = $2`,
    [captureId, userId]
  );
  await client.query(
    `UPDATE capture_session
     SET outcome = 'dismissed', ended_at = now(), accepted_entity_type = NULL, accepted_entity_id = NULL
     WHERE capture_uuid = $1::uuid AND user_id = $2 AND status <> 'matched' AND outcome IN ('added', 'wishlisted')`,
    [captureId, userId]
  );
  return answer("restored", Number(locked.rows[0].shadeId));
}
