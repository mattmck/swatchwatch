/**
 * What keeps a write from losing something (#1039, #1071): the condition a client sends with a change of a
 * polish ("only while it is still as I read it"), and what taking a polish off the wishlist, or off the
 * list, may delete. Everything runs in the caller's transaction on the caller's own row.
 */
import type { PoolClient } from "pg";
import { isPolishStatus, type PolishDetailKind, type PolishExpectation, type PolishStatus } from "swatchwatch-shared";
import { ARCHIVE_EVENT_TYPES, InventoryValidationError, WISHLISTED_EVENT_TYPE } from "./inventory";
import { POLISH_MAX_QUANTITY } from "./polish-request";
import { OWN_PLACE_SQL } from "./storage-places";

type Client = Pick<PoolClient, "query">;

/** The polish is not as the client's `expected` said; nothing was written. */
export class PolishChangedError extends Error {
  constructor() {
    super("This polish was changed somewhere else, so nothing was changed.");
    this.name = "PolishChangedError";
  }
}

/**
 * A removal that did not say the user was asked, of a row that carries something of the user's own (`details`),
 * or of a wishlist polish that was somewhere before (`wasSomewhere`). Clients from before `offWishlist` show
 * this message as it is, so it has to be true, and to say what to do when there is nothing to ask about.
 */
export class PolishHasDetailsError extends Error {
  constructor(readonly details: PolishDetailKind[], wasSomewhere = false) {
    super(
      wasSomewhere && details.every((kind) => kind === "worn")
        ? "This polish was in your collection, Destash or archive before it went on the wishlist, so it was not deleted. Reload the page or update the app, then take it off the wishlist to put it back where it was."
        : "This polish has your own notes, rating or other details on it, so it was not removed."
    );
    this.name = "PolishHasDetailsError";
  }
}

const invalid = (message: string) => new InventoryValidationError(`expected${message}`);

/**
 * The `expected` of a request body; undefined when none was sent. `status` is always part of it: only
 * with it can a polish that is on no list be told from one that is.
 * @throws InventoryValidationError on anything else.
 */
export function parseExpectation(value: unknown): PolishExpectation | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "object" || Array.isArray(value)) throw invalid(" must be an object");
  const { status, quantity, updatedAt } = value as Record<string, unknown>;
  if (status !== null && !isPolishStatus(status)) {
    throw invalid(".status must be a status, or null for a polish that is on no list");
  }
  if (
    quantity !== undefined &&
    (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 0 || quantity > POLISH_MAX_QUANTITY)
  ) {
    throw invalid(`.quantity must be a whole number from 0 to ${POLISH_MAX_QUANTITY}`);
  }
  if (updatedAt !== undefined && (typeof updatedAt !== "string" || Number.isNaN(Date.parse(updatedAt)))) {
    throw invalid(".updatedAt must be the updatedAt of the polish");
  }
  return { status, ...(quantity === undefined ? {} : { quantity }), ...(updatedAt === undefined ? {} : { updatedAt }) };
}

/** $1 user_id, $2 shade_id. */
export const LOCK_EXPECTED_ROW_SQL = `SELECT status, quantity, updated_at AS "updatedAt"
FROM user_inventory_item
WHERE user_id = $1
  AND shade_id = $2
FOR UPDATE`;

/**
 * Lock the caller's row and throw `PolishChangedError` unless it is as `expected`. `updatedAt` is
 * compared as the API returns it, in milliseconds; both sides come from the same column through the
 * same driver. It says nothing about a polish on no list, where it is the catalog's.
 *
 * With no row there is nothing to lock: a row another request adds before this one writes is found by
 * the caller (`inserted` of the upsert).
 */
export async function assertAsExpected(
  client: Client,
  userId: number,
  shadeId: number,
  expected: PolishExpectation
): Promise<void> {
  const { rows } = await client.query<{ status: PolishStatus; quantity: number; updatedAt: Date | string }>(
    LOCK_EXPECTED_ROW_SQL,
    [userId, shadeId]
  );
  const row = rows[0];
  if ((row?.status ?? null) !== expected.status) throw new PolishChangedError();
  if (!row) return;
  if (expected.quantity !== undefined && Number(row.quantity) !== expected.quantity) throw new PolishChangedError();
  if (expected.updatedAt !== undefined && new Date(row.updatedAt).getTime() !== Date.parse(expected.updatedAt)) {
    throw new PolishChangedError();
  }
}

/** True for a text with something in it: not NULL, not empty, not only spaces and line breaks. */
const hasText = (column: string) => `NULLIF(btrim(${column}, E' \\t\\r\\n'), '') IS NOT NULL`;

/**
 * $1 user_id, $2 shade_id. What the row holds of the user's own: all of `PolishDetailKind`, and whether it was
 * archived. Events older than the row are of an earlier one that was removed (D8): they outlive this one too,
 * and before the ♡ the polish was on no list.
 */
export const SELECT_ROW_CONTENTS_SQL = `SELECT ui.inventory_item_id::text AS "inventoryItemId",
       ui.status,
       array_remove(ARRAY[
         CASE WHEN ui.rating IS NOT NULL THEN 'rating' END,
         -- An emptied text is stored as '' by clients that do not send null for it.
         CASE WHEN ${hasText("ui.notes")} THEN 'notes' END,
         CASE WHEN EXISTS (SELECT 1 FROM unnest(ui.tags) AS t(tag) WHERE ${hasText("t.tag")}) THEN 'tags' END,
         CASE WHEN ${hasText("ui.size_display")} THEN 'size' END,
         CASE WHEN ui.purchase_price IS NOT NULL THEN 'price' END,
         CASE WHEN ui.purchase_date IS NOT NULL OR ui.expiration_date IS NOT NULL THEN 'dates' END,
         CASE WHEN ui.tried_at IS NOT NULL THEN 'tried' END,
         CASE WHEN EXISTS (SELECT 1 FROM inventory_nail_photo p WHERE p.inventory_item_id = ui.inventory_item_id) THEN 'photo' END,
         CASE WHEN EXISTS (
           SELECT 1 FROM inventory_event ie
           WHERE ie.inventory_item_id = ui.inventory_item_id AND ie.event_type = 'used' AND ie.created_at >= ui.created_at
         ) THEN 'worn' END
       ], NULL) AS details,
       EXISTS (
         SELECT 1 FROM inventory_event ie
         WHERE ie.inventory_item_id = ui.inventory_item_id
           AND ie.event_type IN (${ARCHIVE_EVENT_TYPES.map((type) => `'${type}'`).join(", ")})
           AND ie.created_at >= ui.created_at
       ) AS archived
FROM user_inventory_item ui
WHERE ui.user_id = $1
  AND ui.shade_id = $2`;

/** $1 inventory_item_id. Where the polish was when it last went on the wishlist (`recordWishlisted`), in this row. */
const SELECT_WISHLISTED_FROM_SQL = `SELECT ie.event_payload->>'previousStatus' AS status,
       (ie.event_payload->>'previousQuantity')::int AS quantity,
       ie.event_payload ? 'previousPlaceId' AS "knowsPlace",
       ie.event_payload->>'previousPlaceId' AS "placeId"
FROM inventory_event ie
JOIN user_inventory_item ui ON ui.inventory_item_id = ie.inventory_item_id
WHERE ie.inventory_item_id = $1::bigint
  AND ie.event_type = '${WISHLISTED_EVENT_TYPE}'
  AND ie.created_at >= ui.created_at
ORDER BY ie.created_at DESC, ie.inventory_event_id DESC
LIMIT 1`;

/**
 * Remember where a polish was when it goes on the wishlist, so that taking it off puts it back there, in its bin
 * too (#1117): the row keeps its place on the wishlist, but "I own it" and its Undo in between can change that.
 */
export async function recordWishlisted(
  client: Client,
  inventoryItemId: string,
  previous: { status: PolishStatus; quantity: number }
): Promise<void> {
  await client.query(
    `INSERT INTO inventory_event (inventory_item_id, user_id, shade_id, event_type, event_payload)
     SELECT ui.inventory_item_id, ui.user_id, ui.shade_id, '${WISHLISTED_EVENT_TYPE}',
            jsonb_build_object('previousStatus', $2::text, 'previousQuantity', $3::int,
                               'previousPlaceId', ui.storage_place_id::text)
     FROM user_inventory_item ui
     WHERE ui.inventory_item_id = $1::bigint`,
    [inventoryItemId, previous.status, previous.quantity]
  );
}

/**
 * What a request to take a polish away does. `delete`: the row goes. `kept`: it was taken off the
 * wishlist and is back where it was. `missing`: the caller has no such row.
 *
 * - **Off the wishlist** (`offWishlist`): a polish that was somewhere before the ♡ goes back there with its
 *   bottles and everything on it. Where it was is in the event `recordWishlisted` wrote; for a row from
 *   before that, its archive event says that it was archived. One that was nowhere goes, when it holds
 *   nothing of the user's own; else the user is asked first (`PolishHasDetailsError` until `confirmed`).
 * - **A delete** (the user asked to remove the polish) takes everything, so of a row with details the
 *   request has to say that the user was asked. Wear history stays either way (D8), so wears alone are
 *   no reason to ask here. A page or app from before `offWishlist` sends a plain delete for its ♡, so a
 *   wishlist polish that was somewhere before is refused too: it would be gone from there.
 *
 * The row must be locked by an earlier statement of the transaction, so that a photo being saved
 * meanwhile is seen.
 */
export async function planRemoval(
  client: Client,
  userId: number,
  shadeId: number,
  { offWishlist, confirmed }: { offWishlist: boolean; confirmed: boolean }
): Promise<"delete" | "kept" | "missing"> {
  if (confirmed && !offWishlist) return "delete";
  const { rows } = await client.query<{ inventoryItemId: string; status: PolishStatus; details: PolishDetailKind[]; archived: boolean }>(
    SELECT_ROW_CONTENTS_SQL,
    [userId, shadeId]
  );
  const row = rows[0];
  if (!row) return "missing";
  if (offWishlist && row.status !== "wishlist") throw new PolishChangedError();
  const from =
    row.status === "wishlist"
      ? (
          await client.query<{ status: string | null; quantity: number | null; knowsPlace: boolean; placeId: string | null }>(
            SELECT_WISHLISTED_FROM_SQL,
            [row.inventoryItemId]
          )
        ).rows[0]
      : undefined;
  const known = isPolishStatus(from?.status) && from.status !== "wishlist";
  if (!offWishlist) {
    const wasSomewhere = row.status === "wishlist" && (known || row.archived);
    if (wasSomewhere || row.details.some((kind) => kind !== "worn")) {
      throw new PolishHasDetailsError(row.details, wasSomewhere);
    }
    return "delete";
  }
  if (!known && !row.archived) {
    if (row.details.length > 0 && !confirmed) throw new PolishHasDetailsError(row.details);
    return "delete";
  }
  // The bin it was in. When that one is gone, the row's own, which a delete emptied, and its Undo filled again
  // with the new id. An event from before places leaves the row's as it is.
  await client.query(
    `UPDATE user_inventory_item
     SET status = $3, quantity = COALESCE($4::int, quantity),
         storage_place_id = CASE WHEN $5::boolean AND $6::bigint IS NULL THEN NULL
                                 ELSE COALESCE(${OWN_PLACE_SQL("$2", "$6")}, storage_place_id) END,
         updated_at = now()
     WHERE inventory_item_id = $1::bigint AND user_id = $2`,
    [
      row.inventoryItemId,
      userId,
      known ? from.status : "archived",
      known ? from.quantity : null,
      known && from.knowsPlace,
      known ? from.placeId : null,
    ]
  );
  await client.query(`DELETE FROM inventory_event WHERE inventory_item_id = $1::bigint AND event_type = '${WISHLISTED_EVENT_TYPE}'`, [
    row.inventoryItemId,
  ]);
  return "kept";
}
