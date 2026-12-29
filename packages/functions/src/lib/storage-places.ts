/**
 * Storage places (#1117): which bin, box or drawer a polish lives in. The rules and the words are in
 * `packages/shared/src/storage-places.ts`; this file is their SQL.
 *
 * - Every statement is scoped to the caller. The foreign key does not check whose place a row points at, so
 *   a place id from a request is only ever used through a lookup with the caller's `user_id` in the same
 *   statement (`OWN_PLACE_SQL`).
 * - A place is read only for a polish the user has (`PLACED_SQL`). An archived row keeps its place, so the
 *   Undo of the archive brings it back; nothing shows, counts or filters by it meanwhile.
 * - A place's name is the user's own words: never in telemetry, a log or an error message.
 * - Rows before places, everywhere: a save locks its inventory row and then, through the foreign key, the
 *   place. The writes here lock the user, then in that order too, and run through `retryDeadlocks`.
 */
import type { QueryResult, QueryResultRow } from "pg";
import {
  PLACED_STATUSES,
  STORAGE_PLACES_MAX,
  STORAGE_UNDO_DELETE_MAX,
  completeOrder,
  type StoragePlace,
  type StoragePlaceAssignResponse,
  type StoragePlaceErrorCode,
  type StoragePlaceMove,
  type StoragePlaceRef,
  type StoragePlacesResponse,
} from "swatchwatch-shared";

/**
 * The most places a user can have after taking a delete back: what two full accounts bring when an admin merges
 * them (`mergePlaces`). A merged account can so undo a delete above the cap, and since a request can only say
 * that it is an Undo, this is also as far as anybody gets with made-up ones.
 */
const STORAGE_PLACES_UNDO_MAX = 2 * STORAGE_PLACES_MAX;

/** The foreign key of `user_inventory_item.storage_place_id`. */
const PLACE_FOREIGN_KEY = "fk_user_inventory_storage_place";

/** Postgres refused a write because its place was deleted between the lookup and the foreign key's own. */
export const isPlaceDeletedMeanwhile = (error: unknown): boolean => {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  return code === "23503" && constraint === PLACE_FOREIGN_KEY;
};

type Client = {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
};

/** Handlers answer 404 (`place_not_found`) or 409 with `message` and `code`. */
export class StoragePlaceError extends Error {
  constructor(
    readonly code: StoragePlaceErrorCode,
    /** The place that has the name already. */
    readonly place?: StoragePlaceRef
  ) {
    super(
      {
        place_not_found: "That place is not there any more.",
        place_name_taken: "You already have a place with that name.",
        too_many_places: `You can have at most ${STORAGE_PLACES_MAX} places.`,
      }[code]
    );
    this.name = "StoragePlaceError";
  }

  get status(): 404 | 409 {
    return this.code === "place_not_found" ? 404 : 409;
  }
}

const PLACED_LIST = PLACED_STATUSES.map((status) => `'${status}'`).join(", ");

/** Row `alias` is of a polish the user has, so its place counts. */
export const PLACED_SQL = (alias: string) => `${alias}.status IN (${PLACED_LIST})`;

/** The caller's own place with this id, else NULL. `userId` and `placeId` are placeholders. */
export const OWN_PLACE_SQL = (userId: string, placeId: string) =>
  `(SELECT own.storage_place_id FROM storage_place own WHERE own.storage_place_id = ${placeId}::bigint AND own.user_id = ${userId})`;

/** `Polish.storagePlace` of inventory row `ui`, whose user is the caller `$1`. */
export const STORAGE_PLACE_JSON_SQL = `CASE WHEN ${PLACED_SQL("ui")} THEN (
      SELECT jsonb_build_object('id', place.storage_place_id::text, 'name', place.name)
      FROM storage_place place
      WHERE place.storage_place_id = ui.storage_place_id
        AND place.user_id = $1
    ) END`;

/**
 * The place of two rows that become one, `kept` and `other` (SQL aliases). Of a polish the user has after it,
 * the kept row's place wins, then the other's; a place that only an archived or wishlist row still carried
 * is nobody's answer to "where is it" and does not come back that way.
 */
export const mergedPlaceSql = (kept: string, other: string) =>
  `CASE WHEN ${PLACED_SQL(kept)} OR ${PLACED_SQL(other)}
     THEN COALESCE(CASE WHEN ${PLACED_SQL(kept)} THEN ${kept}.storage_place_id END,
                   CASE WHEN ${PLACED_SQL(other)} THEN ${other}.storage_place_id END)
     ELSE COALESCE(${kept}.storage_place_id, ${other}.storage_place_id) END`;

/** $1 user_id. */
export const LIST_PLACES_SQL = `SELECT sp.storage_place_id::text AS id,
       sp.name,
       COUNT(ui.inventory_item_id)::int AS count
FROM storage_place sp
LEFT JOIN user_inventory_item ui
  ON ui.storage_place_id = sp.storage_place_id
 AND ui.user_id = $1
 AND ui.shade_id IS NOT NULL
 AND ${PLACED_SQL("ui")}
WHERE sp.user_id = $1
GROUP BY sp.storage_place_id
ORDER BY sp.position, lower(sp.name), sp.storage_place_id`;

/** $1 user_id. The same rows as the list with `place=none`. */
export const COUNT_WITHOUT_PLACE_SQL = `SELECT COUNT(*)::int AS count
FROM user_inventory_item ui
WHERE ui.user_id = $1
  AND ui.shade_id IS NOT NULL
  AND ui.storage_place_id IS NULL
  AND ${PLACED_SQL("ui")}`;

export async function listPlaces(client: Client, userId: number): Promise<StoragePlacesResponse> {
  const places = await client.query<StoragePlace>(LIST_PLACES_SQL, [userId]);
  const without = await client.query<{ count: number }>(COUNT_WITHOUT_PLACE_SQL, [userId]);
  return { places: places.rows, withoutPlace: without.rows[0]?.count ?? 0 };
}

/** One change of a user's places at a time: the cap, the names and the order are about all of them. */
const LOCK_USER_SQL = `SELECT 1 FROM app_user WHERE user_id = $1 FOR NO KEY UPDATE`;

const FIND_BY_NAME_SQL = `SELECT storage_place_id::text AS id, name
FROM storage_place
WHERE user_id = $1
  AND lower(btrim(name)) = lower(btrim($2))`;

async function savedPlace(client: Client, userId: number, id: string) {
  const all = await listPlaces(client, userId);
  const place = all.places.find((candidate) => candidate.id === id);
  if (!place) throw new StoragePlaceError("place_not_found");
  return { ...all, place };
}

/**
 * A new place, after the others. With `undoDelete` it goes back to where it was, and takes the polishes that
 * lived there and still have no place: one that was moved, or put away again since, stays as it is.
 */
export async function createPlace(
  client: Client,
  userId: number,
  name: string,
  undoDelete?: { position: number; shadeIds: number[] }
) {
  await client.query(LOCK_USER_SQL, [userId]);
  const existing = await client.query<StoragePlaceRef>(FIND_BY_NAME_SQL, [userId, name]);
  if (existing.rows[0]) throw new StoragePlaceError("place_name_taken", existing.rows[0]);
  const { rows } = await client.query<{ id: string; position: number }>(
    `SELECT storage_place_id::text AS id, position FROM storage_place WHERE user_id = $1 ORDER BY position, lower(name), storage_place_id`,
    [userId]
  );
  if (rows.length >= (undoDelete ? STORAGE_PLACES_UNDO_MAX : STORAGE_PLACES_MAX)) throw new StoragePlaceError("too_many_places");
  const created = await client.query<{ id: string }>(
    `INSERT INTO storage_place (user_id, name, position) VALUES ($1, $2, $3) RETURNING storage_place_id::text AS id`,
    [userId, name, rows.length === 0 ? 0 : rows[rows.length - 1].position + 1]
  );
  const { id } = created.rows[0];
  if (undoDelete) {
    const order = rows.map((row) => row.id);
    order.splice(undoDelete.position, 0, id);
    await writeOrder(client, userId, order);
    await movePolishes(
      client,
      userId,
      undoDelete.shadeIds.map((shadeId) => ({ shadeId, placeId: Number(id) })),
      { onlyFrom: null, archivedToo: true }
    );
  }
  return savedPlace(client, userId, id);
}

export async function renamePlace(client: Client, userId: number, id: number, name: string) {
  await client.query(LOCK_USER_SQL, [userId]);
  const existing = await client.query<StoragePlaceRef>(FIND_BY_NAME_SQL, [userId, name]);
  if (existing.rows[0] && existing.rows[0].id !== String(id)) {
    // Someone else's id says nothing about the caller's own names.
    const own = await client.query(`SELECT 1 FROM storage_place WHERE storage_place_id = $1 AND user_id = $2`, [id, userId]);
    if (own.rows.length === 0) throw new StoragePlaceError("place_not_found");
    throw new StoragePlaceError("place_name_taken", existing.rows[0]);
  }
  const renamed = await client.query(
    `UPDATE storage_place SET name = $3, updated_at = now() WHERE storage_place_id = $1 AND user_id = $2`,
    [id, userId, name]
  );
  if (!renamed.rowCount) throw new StoragePlaceError("place_not_found");
  return savedPlace(client, userId, String(id));
}

/**
 * The place goes; the polishes stay, without one. The rows are emptied here and not by the foreign key, so that
 * `updated_at` says they were changed. The answer's `undo` takes along the archived ones that kept this place.
 */
export async function deletePlace(client: Client, userId: number, id: number) {
  await client.query(LOCK_USER_SQL, [userId]);
  const order = await client.query<{ id: string; name: string }>(
    `SELECT storage_place_id::text AS id, name FROM storage_place WHERE user_id = $1 ORDER BY position, lower(name), storage_place_id`,
    [userId]
  );
  const position = order.rows.findIndex((row) => row.id === String(id));
  if (position < 0) throw new StoragePlaceError("place_not_found");
  const held = await client.query<{ shadeId: string | null; placed: boolean }>(
    `SELECT ui.shade_id::text AS "shadeId", (${PLACED_SQL("ui")} AND ui.shade_id IS NOT NULL) AS placed
     FROM user_inventory_item ui
     WHERE ui.user_id = $1 AND ui.storage_place_id = $2
     ORDER BY ui.inventory_item_id
     FOR UPDATE`,
    [userId, id]
  );
  await client.query(
    `UPDATE user_inventory_item SET storage_place_id = NULL, updated_at = now() WHERE user_id = $1 AND storage_place_id = $2`,
    [userId, id]
  );
  await client.query(`DELETE FROM storage_place WHERE storage_place_id = $1 AND user_id = $2`, [id, userId]);
  const shadeIds = held.rows.map((row) => row.shadeId).filter((shadeId) => shadeId !== null);
  return {
    ...(await listPlaces(client, userId)),
    deleted: {
      name: order.rows[position].name,
      undo: shadeIds.length <= STORAGE_UNDO_DELETE_MAX ? { position, shadeIds } : null,
      count: held.rows.filter((row) => row.placed).length,
    },
  };
}

/** $1 user_id, $2 the ids in order. */
const WRITE_ORDER_SQL = `UPDATE storage_place sp
SET position = wanted.position - 1, updated_at = now()
FROM unnest($2::bigint[]) WITH ORDINALITY AS wanted(id, position)
WHERE sp.storage_place_id = wanted.id
  AND sp.user_id = $1
  AND sp.position <> wanted.position - 1`;

async function writeOrder(client: Client, userId: number, ids: readonly string[]): Promise<void> {
  await client.query(WRITE_ORDER_SQL, [userId, ids]);
}

/** All or nothing: an id that is not the caller's place writes no order. */
export async function orderPlaces(client: Client, userId: number, ids: readonly string[]): Promise<StoragePlacesResponse> {
  await client.query(LOCK_USER_SQL, [userId]);
  const current = (await listPlaces(client, userId)).places.map((place) => place.id);
  if (ids.some((id) => !current.includes(id))) throw new StoragePlaceError("place_not_found");
  await writeOrder(client, userId, completeOrder(current, ids));
  return listPlaces(client, userId);
}

/** $1 user_id, $2 shade ids. In one order everywhere, so two moves of the same polishes wait and do not deadlock. */
const LOCK_ROWS_SQL = `SELECT ui.shade_id::text AS "shadeId", ui.storage_place_id::text AS "placeId", ${PLACED_SQL("ui")} AS placed
FROM user_inventory_item ui
WHERE ui.user_id = $1
  AND ui.shade_id = ANY($2::bigint[])
ORDER BY ui.inventory_item_id
FOR UPDATE`;

/** $1 user_id, $2 shade ids, $3 the place id of each (NULL: none). */
export const MOVE_ROWS_SQL = `UPDATE user_inventory_item ui
SET storage_place_id = ${OWN_PLACE_SQL("$1", "move.place_id")}, updated_at = now()
FROM unnest($2::bigint[], $3::bigint[]) AS move(shade_id, place_id)
WHERE ui.user_id = $1
  AND ui.shade_id = move.shade_id`;

/**
 * Put polishes the caller has in their places. A polish they do not have (or have archived) is skipped, one
 * that is there already is not written.
 *
 * Which place is a choice, never made from an old copy, so a move carries no `expected`: the last one wins.
 * An Undo is about the row as the move left it, and says so with `onlyFrom`; sent again after a lost answer, it
 * finds them `already` where they were. Every write sets `updated_at`,
 * so a write that does carry `expected` with it sees the move.
 *
 * `archivedToo`: the Undo of a deleted place, which also emptied the rows that only kept it.
 */
export async function movePolishes(
  client: Client,
  userId: number,
  moves: readonly { shadeId: number; placeId: number | null }[],
  { onlyFrom, archivedToo = false }: { onlyFrom?: number | null; archivedToo?: boolean } = {}
): Promise<StoragePlaceAssignResponse> {
  // A delete of a place reads who lives there and then empties it: nothing moves in between the two.
  await client.query(LOCK_USER_SQL, [userId]);
  const wanted = new Map(moves.map((move) => [String(move.shadeId), move.placeId === null ? null : String(move.placeId)]));
  const { rows } = await client.query<{ shadeId: string; placeId: string | null; placed: boolean }>(LOCK_ROWS_SQL, [
    userId,
    [...wanted.keys()],
  ]);
  const targets = [...new Set([...wanted.values()].filter((placeId) => placeId !== null))];
  if (targets.length > 0) {
    // Held until the write, so a place deleted meanwhile cannot turn "moved" into "no place".
    const own = await client.query(
      `SELECT storage_place_id FROM storage_place WHERE user_id = $1 AND storage_place_id = ANY($2::bigint[]) FOR KEY SHARE`,
      [userId, targets]
    );
    if (own.rows.length !== targets.length) throw new StoragePlaceError("place_not_found");
  }
  const from = onlyFrom === undefined ? undefined : onlyFrom === null ? null : String(onlyFrom);
  const has = archivedToo ? rows : rows.filter((row) => row.placed);
  const already = has.filter((row) => row.placeId === wanted.get(row.shadeId));
  const moving = has.filter((row) => row.placeId !== wanted.get(row.shadeId) && (from === undefined || row.placeId === from));
  if (moving.length > 0) {
    await client.query(MOVE_ROWS_SQL, [userId, moving.map((row) => row.shadeId), moving.map((row) => wanted.get(row.shadeId))]);
  }
  return {
    moved: moving.length,
    already: already.length,
    skipped: wanted.size - moving.length - already.length,
    undo: moving.map((row) => ({ shadeId: row.shadeId, storagePlaceId: row.placeId }) satisfies StoragePlaceMove),
  };
}

/**
 * The place a save names, checked before the save writes anything: 404 for one that is not the caller's.
 * The write itself still looks it up (`OWN_PLACE_SQL`). Not locked, because the row comes first, so it can be
 * deleted before the write: that leaves the polish without a place, as if it had been deleted just after, or, when
 * the delete is not committed yet, fails on the foreign key with nothing saved (`isPlaceDeletedMeanwhile`), which
 * is answered as a place that is gone.
 */
export async function assertOwnPlace(client: Client, userId: number, placeId: number | null | undefined): Promise<void> {
  if (placeId === null || placeId === undefined) return;
  const own = await client.query(`SELECT 1 FROM storage_place WHERE storage_place_id = $1 AND user_id = $2`, [placeId, userId]);
  if (own.rows.length === 0) throw new StoragePlaceError("place_not_found");
}

/**
 * An admin merges the caller's second account into the first (`functions/admin-users.ts`). A place with a name
 * the kept account has too joins it, the others move over after its own. Runs before the rows move, so every
 * row of the source points at a place of the kept account by then. The cap is for making places: a merged
 * account may have more, and keeps them.
 */
export async function mergePlaces(client: Client, sourceUserId: number, targetUserId: number): Promise<number> {
  await client.query(
    `UPDATE user_inventory_item ui
     SET storage_place_id = kept.storage_place_id
     FROM storage_place source
     JOIN storage_place kept
       ON kept.user_id = $2
      AND lower(btrim(kept.name)) = lower(btrim(source.name))
     WHERE source.user_id = $1
       AND ui.user_id = $1
       AND ui.storage_place_id = source.storage_place_id`,
    [sourceUserId, targetUserId]
  );
  await client.query(
    `DELETE FROM storage_place source
     USING storage_place kept
     WHERE source.user_id = $1
       AND kept.user_id = $2
       AND lower(btrim(kept.name)) = lower(btrim(source.name))`,
    [sourceUserId, targetUserId]
  );
  const moved = await client.query(
    `UPDATE storage_place
     SET user_id = $2,
         position = position + (SELECT COALESCE(MAX(kept.position), -1) + 1 FROM storage_place kept WHERE kept.user_id = $2),
         updated_at = now()
     WHERE user_id = $1`,
    [sourceUserId, targetUserId]
  );
  return moved.rowCount ?? 0;
}
