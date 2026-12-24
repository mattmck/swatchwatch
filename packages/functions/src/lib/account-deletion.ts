import type { QueryResult, QueryResultRow } from "pg";
import { clearDeletedAccountMarker, deleteRowlessBlobsInFolder, isSweepableUserMediaUrl } from "./orphan-media-sweep";

/**
 * Self-serve account deletion (#539, `DELETE /api/account`).
 *
 * Two phases, so a failure part-way never leaves the account row gone with blobs nobody can find:
 *
 * 1. `deleteAccountRows`, inside ONE transaction: lock the `app_user` row, refuse admin accounts,
 *    read the user's private media rows, delete every row the user owns (listed below), their
 *    private `user_submitted` shades nothing else uses, and last the `app_user` row. Right before
 *    that last delete the route stores a marker blob for the account (`beforeAccountDelete`). Any
 *    error, the marker's included, rolls the whole thing back: nothing is deleted.
 * 2. `deleteUserMedia`, after the commit: delete each photo's blob, then its `image_asset` row,
 *    then every blob under the user's `{userId}/` folder in the private media container that no
 *    `image_asset` row names. An `image_asset` row is deleted only once its blob is gone, so a
 *    blob that could not be deleted keeps its row (unreferenced, `owner_type = 'user'`), which is
 *    what the daily orphan-media sweep (`lib/orphan-media-sweep.ts`) retries. A blob with no row
 *    that is still there (the host stopped after the commit, the folder could not be listed, a
 *    delete failed) is retried by the same sweep's marker pass, which cleans the folder of every
 *    marked account that no longer exists; the marker is removed when the folder holds no rowless
 *    blob. Failures are counted and logged, never thrown: the account is already gone.
 *
 * Shared catalog rows (brands, active shades, catalog images) are never deleted or changed.
 * Every statement is scoped to the authenticated user id.
 */

type Queryable = {
  query<R extends QueryResultRow = any>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
};

/** Why an account is not deleted through this route. */
export type AccountDeletionRefusal = "admin_account" | "owns_admin_data";

/** Row counts of one deletion. Numbers only: safe to send to telemetry. */
export interface AccountDeletionCounts {
  inventoryItems: number;
  manicures: number;
  captureSessions: number;
  looks: number;
  shareLinks: number;
  importSessions: number;
  privateShades: number;
}

/** A private photo whose blob must be deleted after the rows are gone. */
export interface UserMediaAsset {
  imageId: string;
  storageUrl: string;
  thumbUrl: string | null;
  /**
   * `image_asset.owner_id`, which names the blob's `{ownerId}/` folder: the user, or an account
   * an admin merged into the user (the merge moves the rows that point at a photo, not the photo).
   */
  ownerId: number;
}

export type AccountRowsOutcome =
  | { status: "deleted"; counts: AccountDeletionCounts; media: UserMediaAsset[]; mediaLeftInPlace: number }
  | { status: "refused"; reason: AccountDeletionRefusal }
  /** No `app_user` row (a second request raced the first): nothing left to delete. */
  | { status: "not_found" };

/** `$1` user id. The row lock makes a concurrent insert for this user wait, then fail its foreign key. */
export const LOCK_ACCOUNT_SQL = `
  SELECT COALESCE(role, 'user') AS "role"
  FROM app_user
  WHERE user_id = $1
  FOR UPDATE`;

/**
 * `$1` user id. Bottle-eval samples are shared admin data that would cascade away with the
 * account, and so would a frame this account uploaded into another admin's sample: the frame's
 * image is stored under the uploader's id, and deleting that image row cascades to the frame.
 */
export const OWNS_BOTTLE_EVAL_SQL = `
  SELECT (
    EXISTS (SELECT 1 FROM bottle_eval_sample WHERE created_by_user_id = $1)
    OR EXISTS (
      SELECT 1 FROM bottle_eval_frame f
      JOIN image_asset ia ON ia.image_id = f.image_id
      WHERE ia.owner_type = 'user' AND ia.owner_id = $1
    )
  ) AS "ownsEvalSamples"`;

/**
 * `$1` user id → every private media row that is the user's: the rows they own, plus rows left by
 * an account an admin merged into them. Such a row still carries the merged account's id, so it is
 * taken only when that account no longer exists, one of the user's own nail photos, manis or
 * capture frames points at it, and no other user's row does. A row that a catalog swatch, a
 * bottle-eval frame or another user's submission points at is never taken: it and its blob stay.
 */
export const SELECT_USER_MEDIA_SQL = `
  SELECT ia.image_id::text AS "imageId", ia.storage_url AS "storageUrl", ia.thumb_url AS "thumbUrl",
         ia.owner_id::text AS "ownerId"
  FROM image_asset ia
  WHERE ia.owner_type = 'user'
    AND (
      ia.owner_id = $1
      OR (
        NOT EXISTS (SELECT 1 FROM app_user u WHERE u.user_id = ia.owner_id)
        AND (
          EXISTS (
            SELECT 1 FROM inventory_nail_photo np
            JOIN user_inventory_item ui ON ui.inventory_item_id = np.inventory_item_id
            WHERE np.image_id = ia.image_id AND ui.user_id = $1
          )
          OR EXISTS (SELECT 1 FROM manicure m WHERE m.photo_image_id = ia.image_id AND m.user_id = $1)
          OR EXISTS (
            SELECT 1 FROM capture_frame cf
            JOIN capture_session cs ON cs.capture_session_id = cf.capture_session_id
            WHERE cf.image_id = ia.image_id AND cs.user_id = $1
          )
        )
        AND NOT EXISTS (
          SELECT 1 FROM inventory_nail_photo np
          JOIN user_inventory_item ui ON ui.inventory_item_id = np.inventory_item_id
          WHERE np.image_id = ia.image_id AND ui.user_id <> $1
        )
        AND NOT EXISTS (SELECT 1 FROM manicure m WHERE m.photo_image_id = ia.image_id AND m.user_id <> $1)
        AND NOT EXISTS (
          SELECT 1 FROM capture_frame cf
          JOIN capture_session cs ON cs.capture_session_id = cf.capture_session_id
          WHERE cf.image_id = ia.image_id AND cs.user_id <> $1
        )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM swatch sw WHERE sw.image_id_original = ia.image_id OR sw.image_id_normalized = ia.image_id
    )
    AND NOT EXISTS (SELECT 1 FROM bottle_eval_frame f WHERE f.image_id = ia.image_id)
    AND NOT EXISTS (
      SELECT 1 FROM submission_media sm
      JOIN user_submission us ON us.submission_id = sm.submission_id
      WHERE sm.image_id = ia.image_id AND us.user_id <> $1
    )
  ORDER BY ia.image_id`;

/**
 * `$1` user id → the user's private shades that nothing else uses, locked. A shade is only ever
 * deleted when it is still `user_submitted` (an approved shade is catalog data and stays), this
 * user created it, no other user holds or has worn it or accepted it in a Rapid Add session
 * (`capture_session.accepted_entity_id`, which has no foreign key), and no catalog or admin row
 * points at it.
 */
export const SELECT_PRIVATE_SHADES_SQL = `
  SELECT s.shade_id::text AS "shadeId"
  FROM shade s
  WHERE s.created_by_user_id = $1
    AND s.status = 'user_submitted'
    AND NOT EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id AND ui.user_id <> $1)
    AND NOT EXISTS (
      SELECT 1 FROM manicure_polish mp
      JOIN manicure m ON m.manicure_id = mp.manicure_id
      WHERE mp.shade_id = s.shade_id AND m.user_id <> $1
    )
    AND NOT EXISTS (SELECT 1 FROM inventory_event ie WHERE ie.shade_id = s.shade_id AND ie.user_id <> $1)
    AND NOT EXISTS (SELECT 1 FROM user_shade_barcode b WHERE b.shade_id = s.shade_id AND b.user_id <> $1)
    AND NOT EXISTS (
      SELECT 1 FROM capture_session cs
      WHERE cs.accepted_entity_type = 'shade' AND cs.accepted_entity_id = s.shade_id AND cs.user_id <> $1
    )
    AND NOT EXISTS (SELECT 1 FROM shade other WHERE other.merged_into_shade_id = s.shade_id)
    AND NOT EXISTS (SELECT 1 FROM sku k WHERE k.shade_id = s.shade_id)
    AND NOT EXISTS (SELECT 1 FROM swatch sw WHERE sw.shade_id = s.shade_id)
    AND NOT EXISTS (SELECT 1 FROM shade_source_product ssp WHERE ssp.shade_id = s.shade_id)
    AND NOT EXISTS (SELECT 1 FROM color_training_sample cts WHERE cts.shade_id = s.shade_id)
    AND NOT EXISTS (SELECT 1 FROM bottle_eval_sample bes WHERE bes.shade_id = s.shade_id)
  ORDER BY s.shade_id
  FOR UPDATE OF s`;

/**
 * The user-owned tables, in delete order, each with a `user_id = $1` statement. Rows in child
 * tables go with their parent by `ON DELETE CASCADE`:
 * `capture_session` → `capture_frame`, `capture_question` → `capture_answer`;
 * `manicure` → `manicure_polish`; `user_inventory_item` → `inventory_nail_photo`;
 * `user_look` → `look_share`; `user_submission` → `submission_media`, `submission_fact`,
 * `proposal_patch`. The final `app_user` delete also cascades to every one of these, so a table
 * added later with `ON DELETE CASCADE` is covered even before it is listed here.
 */
export const USER_OWNED_DELETES: ReadonlyArray<{ table: string; sql: string; count?: keyof AccountDeletionCounts }> = [
  // Affiliate click log: the schema would only null the user id, which keeps the user's clicks.
  { table: "click_event", sql: `DELETE FROM click_event WHERE user_id = $1` },
  { table: "capture_answer", sql: `DELETE FROM capture_answer WHERE user_id = $1` },
  { table: "user_shade_barcode", sql: `DELETE FROM user_shade_barcode WHERE user_id = $1` },
  { table: "capture_session", sql: `DELETE FROM capture_session WHERE user_id = $1`, count: "captureSessions" },
  { table: "polish_import_session", sql: `DELETE FROM polish_import_session WHERE user_id = $1`, count: "importSessions" },
  { table: "look_share", sql: `DELETE FROM look_share WHERE user_id = $1`, count: "shareLinks" },
  { table: "wishlist_share", sql: `DELETE FROM wishlist_share WHERE user_id = $1`, count: "shareLinks" },
  { table: "user_look", sql: `DELETE FROM user_look WHERE user_id = $1`, count: "looks" },
  { table: "inventory_event", sql: `DELETE FROM inventory_event WHERE user_id = $1` },
  { table: "manicure", sql: `DELETE FROM manicure WHERE user_id = $1`, count: "manicures" },
  { table: "user_inventory_item", sql: `DELETE FROM user_inventory_item WHERE user_id = $1`, count: "inventoryItems" },
  { table: "user_submission", sql: `DELETE FROM user_submission WHERE user_id = $1` },
  { table: "user_external_identities", sql: `DELETE FROM user_external_identities WHERE user_id = $1` },
];

/** `$1` shade ids from `SELECT_PRIVATE_SHADES_SQL`. `shade_alias` has no cascade. */
export const DELETE_PRIVATE_SHADE_ALIASES_SQL = `
  DELETE FROM shade_alias
  WHERE shade_id = ANY($1::bigint[])`;

/** `$1` shade ids, `$2` user id. Re-states the ownership rule, so only the user's private shades can go. */
export const DELETE_PRIVATE_SHADES_SQL = `
  DELETE FROM shade
  WHERE shade_id = ANY($1::bigint[])
    AND created_by_user_id = $2
    AND status = 'user_submitted'`;

/**
 * `$1` user id. Capture frames whose bytes were already released carry an `inline://` placeholder
 * and have no blob, so their rows go inside the transaction. Rows something outside the user's
 * data still points at are left alone.
 */
export const DELETE_BLOBLESS_MEDIA_SQL = `
  DELETE FROM image_asset ia
  WHERE ia.image_id = ANY($1::bigint[])
    AND ia.owner_type = 'user'
    AND ia.owner_id = ANY($2::bigint[])
    AND ia.storage_url LIKE 'inline://%'
    AND NOT EXISTS (
      SELECT 1 FROM swatch sw WHERE sw.image_id_original = ia.image_id OR sw.image_id_normalized = ia.image_id
    )
    AND NOT EXISTS (SELECT 1 FROM submission_media sm WHERE sm.image_id = ia.image_id)`;

export const DELETE_ACCOUNT_SQL = `
  DELETE FROM app_user
  WHERE user_id = $1`;

/**
 * `$1` image ids whose blobs are gone, `$2` the owner ids they were selected under (the deleted
 * user and any account merged into them). Runs after the account is gone, so no owner may still
 * exist: a live user's photo row can never be deleted here. A row that a swatch, a submission or a
 * bottle-eval frame points at is skipped, so one such reference cannot fail the whole statement.
 */
export const DELETE_MEDIA_ROWS_SQL = `
  DELETE FROM image_asset ia
  WHERE ia.image_id = ANY($1::bigint[])
    AND ia.owner_type = 'user'
    AND ia.owner_id = ANY($2::bigint[])
    AND NOT EXISTS (SELECT 1 FROM app_user u WHERE u.user_id = ia.owner_id)
    AND NOT EXISTS (
      SELECT 1 FROM swatch sw WHERE sw.image_id_original = ia.image_id OR sw.image_id_normalized = ia.image_id
    )
    AND NOT EXISTS (SELECT 1 FROM submission_media sm WHERE sm.image_id = ia.image_id)
    AND NOT EXISTS (SELECT 1 FROM bottle_eval_frame f WHERE f.image_id = ia.image_id)`;

/** `$1` owner ids → the ones that still have an account. Their folders are never touched. */
export const SELECT_LIVE_OWNERS_SQL = `
  SELECT user_id::text AS "userId"
  FROM app_user
  WHERE user_id = ANY($1::bigint[])`;

function emptyCounts(): AccountDeletionCounts {
  return {
    inventoryItems: 0,
    manicures: 0,
    captureSessions: 0,
    looks: 0,
    shareLinks: 0,
    importSessions: 0,
    privateShades: 0,
  };
}

/**
 * Phase 1: delete everything `userId` owns in the database. Call inside `transaction()`; any
 * thrown error must roll the transaction back.
 */
export async function deleteAccountRows(
  client: Queryable,
  userId: number,
  options: {
    /**
     * Runs once every row but the account's own is deleted, right before the account row goes.
     * If it throws, the transaction rolls back. The route uses it to store the deletion marker
     * (`deletedAccountMarkerName`), so no deletion can commit without one.
     */
    beforeAccountDelete?: () => Promise<void>;
  } = {}
): Promise<AccountRowsOutcome> {
  const locked = await client.query<{ role: string }>(LOCK_ACCOUNT_SQL, [userId]);
  const account = locked.rows[0];
  if (!account) return { status: "not_found" };
  if (account.role === "admin") return { status: "refused", reason: "admin_account" };

  const evalCheck = await client.query<{ ownsEvalSamples: boolean }>(OWNS_BOTTLE_EVAL_SQL, [userId]);
  if (evalCheck.rows[0]?.ownsEvalSamples === true) return { status: "refused", reason: "owns_admin_data" };

  const mediaRows: UserMediaAsset[] = (
    await client.query<Omit<UserMediaAsset, "ownerId"> & { ownerId: string }>(SELECT_USER_MEDIA_SQL, [userId])
  ).rows.map((row) => ({ ...row, ownerId: Number(row.ownerId) }));
  // A blob is only ever deleted from the folder of the row's own owner.
  const media = mediaRows.filter((row) => isSweepableUserMediaUrl(row.storageUrl, row.ownerId));
  const blobless = mediaRows.filter((row) => typeof row.storageUrl === "string" && row.storageUrl.startsWith("inline://"));

  const privateShadeIds = (
    await client.query<{ shadeId: string }>(SELECT_PRIVATE_SHADES_SQL, [userId])
  ).rows.map((row) => row.shadeId);

  const counts = emptyCounts();
  for (const step of USER_OWNED_DELETES) {
    const result = await client.query(step.sql, [userId]);
    if (step.count) counts[step.count] += result.rowCount ?? 0;
  }

  if (privateShadeIds.length > 0) {
    await client.query(DELETE_PRIVATE_SHADE_ALIASES_SQL, [privateShadeIds]);
    const shades = await client.query(DELETE_PRIVATE_SHADES_SQL, [privateShadeIds, userId]);
    counts.privateShades = shades.rowCount ?? 0;
  }

  if (blobless.length > 0) {
    await client.query(DELETE_BLOBLESS_MEDIA_SQL, [
      blobless.map((row) => row.imageId),
      [...new Set(blobless.map((row) => row.ownerId))],
    ]);
  }
  await options.beforeAccountDelete?.();
  await client.query(DELETE_ACCOUNT_SQL, [userId]);

  return {
    status: "deleted",
    counts,
    media,
    // Neither a blob under the user's folder nor a placeholder: unknown storage, so the row stays.
    mediaLeftInPlace: mediaRows.length - media.length - blobless.length,
  };
}

export interface UserMediaDeleteDeps {
  query: Queryable["query"];
  /** Deletes a user-media blob: true when deleted, false when it did not exist (404). */
  deleteBlob(storageUrl: string): Promise<boolean>;
  /** Blobs under `prefix` in the private media container, or null when storage is not configured. */
  listBlobs(prefix: string): Promise<Array<{ name: string; url: string }> | null>;
  warn?: (message: string, error?: unknown) => void;
}

export interface UserMediaDeleteResult {
  /** Photos whose blobs are gone (deleted now, or already missing). */
  assetsDeleted: number;
  /** Photos with a blob that could not be deleted; their `image_asset` row is kept for the orphan-media sweep. */
  assetsFailed: number;
  /** Blobs with no `image_asset` row that were deleted from the folders. */
  strayBlobsDeleted: number;
  /** Distinct blobs known to be still in storage after this run (each counted once). */
  blobsRemaining: number;
  /** True when a folder could not be read, so `blobsRemaining` may miss blobs that have no row. */
  listFailed: boolean;
}

/**
 * Phase 2: delete the user's private media. Never throws. `media` is what `deleteAccountRows`
 * returned; `userId` no longer has an `app_user` row, but its `{userId}/` folder and the
 * `image_asset.owner_id` values still name it (ids are never reused). The folders looked at are
 * the user's own and those of the accounts merged into them that `media` names.
 *
 * In a folder, only a blob that no `image_asset` row names is deleted directly. A blob with a row
 * is deleted only through that row (the rows in `media`), so a photo whose row is deliberately
 * kept, such as a merged account's photo that another user's data points at, keeps its blob.
 *
 * What is left behind is retried by the daily orphan-media sweep: a blob with a row by the row
 * sweep, a blob with no row in the user's own folder by its marker pass
 * (`sweepDeletedAccountFolders`), for as long as the account's deletion marker exists.
 * `markerUrl` is that marker: it is removed here once the user's own folder was read and holds no
 * rowless blob, and kept otherwise.
 */
export async function deleteUserMedia(
  deps: UserMediaDeleteDeps,
  userId: number,
  media: readonly UserMediaAsset[],
  markerUrl: string | null = null
): Promise<UserMediaDeleteResult> {
  const result: UserMediaDeleteResult = {
    assetsDeleted: 0,
    assetsFailed: 0,
    strayBlobsDeleted: 0,
    blobsRemaining: 0,
    listFailed: false,
  };
  // Every blob known to be still in storage, by URL, so one that fails twice counts once.
  const pending = new Set<string>();
  const blobUrls = (asset: UserMediaAsset): string[] =>
    [asset.storageUrl, asset.thumbUrl].filter(
      (url): url is string => typeof url === "string" && isSweepableUserMediaUrl(url, asset.ownerId)
    );

  // Folders this run may touch: the deleted user's, and those of merged accounts `media` names,
  // once it is confirmed that no such account exists any more (checked again here, not trusted).
  const ownerIds = [userId];
  const mergedOwnerIds = [...new Set(media.map((asset) => asset.ownerId))].filter((id) => id !== userId);
  if (mergedOwnerIds.length > 0) {
    try {
      const live = new Set(
        (await deps.query<{ userId: string }>(SELECT_LIVE_OWNERS_SQL, [mergedOwnerIds])).rows.map((row) => Number(row.userId))
      );
      ownerIds.push(...mergedOwnerIds.filter((id) => !live.has(id)));
    } catch (error) {
      deps.warn?.("[account-deletion] Could not check merged accounts (their photos are left to the orphan-media sweep)", error);
    }
  }

  const gone: string[] = [];
  for (const asset of media) {
    // Re-checked here so this function can never delete outside the folder of the row's owner.
    if (!isSweepableUserMediaUrl(asset.storageUrl, asset.ownerId)) continue;
    if (!ownerIds.includes(asset.ownerId)) {
      result.assetsFailed += 1;
      for (const url of blobUrls(asset)) pending.add(url);
      continue;
    }
    let failed = false;
    for (const url of blobUrls(asset)) {
      try {
        await deps.deleteBlob(url);
      } catch (error) {
        failed = true;
        pending.add(url);
        deps.warn?.(`[account-deletion] Blob delete failed for image ${asset.imageId} (left to the orphan-media sweep)`, error);
      }
    }
    if (failed) result.assetsFailed += 1;
    else gone.push(asset.imageId);
  }
  result.assetsDeleted = gone.length;

  if (gone.length > 0) {
    try {
      await deps.query(DELETE_MEDIA_ROWS_SQL, [gone, ownerIds]);
    } catch (error) {
      // The blobs are gone; the sweep removes these rows (it treats a missing blob as deleted).
      deps.warn?.(`[account-deletion] image_asset cleanup failed for ${gone.length} rows (left to the orphan-media sweep)`, error);
    }
  }

  // Whatever in each folder has no row: a blob an upload wrote before its row insert failed.
  for (const ownerId of ownerIds) {
    const folder = await deleteRowlessBlobsInFolder(
      { query: deps.query, deleteBlob: deps.deleteBlob, listBlobs: deps.listBlobs, warn: deps.warn },
      ownerId
    );
    if (!folder.checked) result.listFailed = true;
    result.strayBlobsDeleted += folder.deleted;
    for (const url of folder.failedUrls) pending.add(url);
    if (ownerId === userId && markerUrl && folder.checked && folder.failedUrls.length === 0) {
      await clearDeletedAccountMarker({ deleteBlob: deps.deleteBlob, warn: deps.warn }, markerUrl);
    }
  }

  result.blobsRemaining = pending.size;
  return result;
}
