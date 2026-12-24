import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { isUserMediaStorageUrl, storageUrlBlobName, userMediaContainer } from "./blob-storage";

/**
 * Orphaned private media sweep (#319, decision D9).
 *
 * Owner-scoped `image_asset` rows (`owner_type = 'user'`) and their blobs in USER_MEDIA_CONTAINER
 * are left behind when the row that referenced them is cascade-deleted outside the API (an
 * `app_user` delete, or an admin shade merge removing a user's duplicate inventory row). The
 * timer in `functions/orphan-media-sweep.ts` calls `sweepOrphanedUserMedia` to delete them.
 *
 * Safety rules:
 * - "Referenced" means any foreign key into `image_asset`, discovered from `pg_constraint` on every
 *   run, so a table added later is respected without touching this file (deleting a still-
 *   referenced asset would cascade into, or null out, that table's rows).
 * - Only `owner_type = 'user'` rows older than the grace period (by `captured_at`; rows with no
 *   `captured_at` are never swept), so uploads still in progress are never touched.
 * - Only blobs in USER_MEDIA_CONTAINER whose path starts with the row's `owner_id/`. Anything else
 *   (catalog `v2` imagery, `inline://` capture frames, other containers) is skipped, and the row
 *   is kept.
 * - A blob URL shared with any other `image_asset` row is never deleted.
 * - Each asset is locked (`FOR UPDATE SKIP LOCKED`) and re-checked before deleting, so a reference
 *   added since the scan (which needs a key-share lock on the row) either wins or waits.
 * - The blob is deleted before the row: a failed row delete is retried on the next run (the blob
 *   is then a 404, counted as `blobMissing`), while the reverse order could leak a blob forever.
 *
 * A second pass (`sweepDeletedAccountFolders`, #539, at the end of this file) handles blobs that
 * have no row at all, which the row sweep above can never find: account deletion leaves a marker
 * blob for the account, and the pass deletes the rowless blobs in the folder of every marked
 * account that no longer exists.
 */

export const DEFAULT_ORPHAN_MEDIA_SWEEP_SCHEDULE = "0 17 3 * * *";

export const ORPHAN_MEDIA_SWEEP_LIMITS = {
  graceSeconds: { fallback: 86_400, min: 3_600, max: 2_592_000 },
  batchSize: { fallback: 100, min: 1, max: 1_000 },
  maxPerRun: { fallback: 2_000, min: 1, max: 20_000 },
} as const;

export interface OrphanMediaSweepConfig {
  /** Minimum age (by `captured_at`) before an unreferenced asset may be deleted. */
  graceSeconds: number;
  /** Candidates fetched per scan query. */
  batchSize: number;
  /** Most candidates examined in one run (bounds the timer's run time). */
  maxPerRun: number;
}

function clampIntEnv(
  value: string | undefined,
  limits: { fallback: number; min: number; max: number }
): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed)) return limits.fallback;
  return Math.min(limits.max, Math.max(limits.min, parsed));
}

/** Sweep NCRONTAB schedule from `ORPHAN_MEDIA_SWEEP_SCHEDULE` (default daily at 03:17 UTC). */
export function orphanMediaSweepSchedule(env: NodeJS.ProcessEnv = process.env): string {
  return env.ORPHAN_MEDIA_SWEEP_SCHEDULE?.trim() || DEFAULT_ORPHAN_MEDIA_SWEEP_SCHEDULE;
}

export function getOrphanMediaSweepConfig(env: NodeJS.ProcessEnv = process.env): OrphanMediaSweepConfig {
  return {
    graceSeconds: clampIntEnv(env.ORPHAN_MEDIA_SWEEP_GRACE_SECONDS, ORPHAN_MEDIA_SWEEP_LIMITS.graceSeconds),
    batchSize: clampIntEnv(env.ORPHAN_MEDIA_SWEEP_BATCH_SIZE, ORPHAN_MEDIA_SWEEP_LIMITS.batchSize),
    maxPerRun: clampIntEnv(env.ORPHAN_MEDIA_SWEEP_MAX_PER_RUN, ORPHAN_MEDIA_SWEEP_LIMITS.maxPerRun),
  };
}

type Queryable = {
  query<R extends QueryResultRow = any>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
};

/** One single-column foreign key into `image_asset(image_id)`. */
export interface ImageAssetReference {
  schema: string;
  table: string;
  column: string;
}

export class OrphanMediaSweepError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OrphanMediaSweepError";
  }
}

/**
 * Every foreign key into `image_asset`, from the catalog. Fails closed (throws) when a key is
 * multi-column or does not target `image_id`, since the reference check below could not cover it.
 */
export async function loadImageAssetReferences(db: Queryable): Promise<ImageAssetReference[]> {
  const result = await db.query<{
    schema: string;
    table: string;
    columns: string[] | null;
    referencedColumns: string[] | null;
    constraintName: string;
  }>(
    `SELECT n.nspname AS "schema",
            cl.relname AS "table",
            c.conname AS "constraintName",
            ARRAY(SELECT a.attname::text
                  FROM unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
                  ORDER BY k.ord) AS "columns",
            ARRAY(SELECT a.attname::text
                  FROM unnest(c.confkey) WITH ORDINALITY AS k(attnum, ord)
                  JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.attnum
                  ORDER BY k.ord) AS "referencedColumns"
     FROM pg_constraint c
     JOIN pg_class cl ON cl.oid = c.conrelid
     JOIN pg_namespace n ON n.oid = cl.relnamespace
     WHERE c.contype = 'f'
       AND c.confrelid = 'image_asset'::regclass
     ORDER BY n.nspname, cl.relname, c.conname`
  );

  return result.rows.map((row) => {
    const columns = row.columns ?? [];
    const referenced = row.referencedColumns ?? [];
    if (columns.length !== 1 || referenced.length !== 1 || referenced[0] !== "image_id") {
      throw new OrphanMediaSweepError(
        `Unsupported foreign key ${row.constraintName} on ${row.schema}.${row.table} into image_asset`
      );
    }
    return { schema: row.schema, table: row.table, column: columns[0] };
  });
}

function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/** `NOT EXISTS (...)` per reference against `ia.image_id`, ANDed; `TRUE` when there are none. */
export function buildUnreferencedSql(references: readonly ImageAssetReference[]): string {
  if (references.length === 0) return "TRUE";
  return references
    .map(
      (ref) =>
        `NOT EXISTS (SELECT 1 FROM ${quoteIdent(ref.schema)}.${quoteIdent(ref.table)} r ` +
        `WHERE r.${quoteIdent(ref.column)} = ia.image_id)`
    )
    .join("\n       AND ");
}

/**
 * Keyset page of unreferenced user assets past the grace period whose URL contains
 * `/<user-media container>/<owner_id>/`. Params: $1 grace seconds, $2 last image_id seen, $3 limit,
 * $4 pattern prefix from `userMediaUrlLikePrefix`. The ILIKE is only a prefilter, so rows that can
 * never be swept (catalog blobs, `inline://` capture frames, other owners' paths) are not rescanned
 * every run and cannot crowd out real orphans; `isSweepableUserMediaUrl` decides.
 */
export function buildCandidateSql(references: readonly ImageAssetReference[]): string {
  return `SELECT ia.image_id::text AS "imageId"
     FROM image_asset ia
     WHERE ia.owner_type = 'user'
       AND ia.captured_at IS NOT NULL
       AND ia.captured_at < now() - make_interval(secs => $1)
       AND ia.image_id > $2
       AND ia.storage_url ILIKE ($4 || ia.owner_id::text || '/%')
       AND ${buildUnreferencedSql(references)}
     ORDER BY ia.image_id
     LIMIT $3`;
}

/** `%/<container>/` with LIKE wildcards in the container name escaped (the SQL appends `<owner_id>/%`). */
export function userMediaUrlLikePrefix(container: string): string {
  return `%/${container.replace(/[\\%_]/g, (ch) => `\\${ch}`)}/`;
}

/**
 * True when no other `image_asset` row uses `ia`'s blob or thumbnail URL (every upload path writes
 * a fresh UUID name today; this keeps a future dedupe/reuse path from losing a live photo's blob).
 */
const BLOB_NOT_SHARED_SQL = `NOT EXISTS (
           SELECT 1 FROM image_asset o
           WHERE o.image_id <> ia.image_id
             AND (o.storage_url IN (ia.storage_url, ia.thumb_url) OR o.thumb_url IN (ia.storage_url, ia.thumb_url))
         )`;

/**
 * True when `storageUrl` is a blob the sweep may delete for `ownerId`: in USER_MEDIA_CONTAINER and
 * under the owner's `{ownerId}/` prefix (every user-media upload path starts with it).
 */
export function isSweepableUserMediaUrl(storageUrl: unknown, ownerId: string | number): boolean {
  if (typeof storageUrl !== "string" || storageUrl.trim().length === 0) return false;
  if (!isUserMediaStorageUrl(storageUrl)) return false;
  const [owner, ...rest] = storageUrlBlobName(storageUrl).split("/");
  return owner === String(ownerId) && rest.length > 0;
}

export interface OrphanMediaSweepResult {
  /** Unreferenced candidates examined. */
  scanned: number;
  /** image_asset rows deleted (their blobs deleted or already gone). */
  deleted: number;
  /** Deleted rows whose blob was already missing (404). */
  blobMissing: number;
  /** Candidates whose blob or row delete failed; retried on the next run. */
  failed: number;
  /** Candidates left alone: not a user-media blob, locked, referenced again, or gone since the scan. */
  skipped: number;
  /** True when the run stopped at `maxPerRun` with candidates possibly left. */
  truncated: boolean;
}

export interface OrphanMediaSweepDeps {
  query: Queryable["query"];
  transaction<T>(callback: (client: Pick<PoolClient, "query">) => Promise<T>): Promise<T>;
  /** Deletes a user-media blob: true when deleted, false when it did not exist (404). */
  deleteBlob(storageUrl: string): Promise<boolean>;
  log?: (message: string) => void;
  warn?: (message: string, error: unknown) => void;
}

type CandidateOutcome = "deleted" | "blobMissing" | "failed" | "skipped";

async function sweepCandidate(
  deps: OrphanMediaSweepDeps,
  imageId: string,
  unreferencedSql: string,
  graceSeconds: number
): Promise<CandidateOutcome> {
  let blobDeleted = false;
  try {
    return await deps.transaction(async (client) => {
      const locked = await client.query<{ ownerId: string; storageUrl: string; thumbUrl: string | null }>(
        `SELECT ia.owner_id::text AS "ownerId", ia.storage_url AS "storageUrl", ia.thumb_url AS "thumbUrl"
         FROM image_asset ia
         WHERE ia.image_id = $1
           AND ia.owner_type = 'user'
           AND ia.captured_at IS NOT NULL
           AND ia.captured_at < now() - make_interval(secs => $2)
         FOR UPDATE SKIP LOCKED`,
        [imageId, graceSeconds]
      );
      const asset = locked.rows[0];
      if (!asset || !isSweepableUserMediaUrl(asset.storageUrl, asset.ownerId)) return "skipped";

      // Re-check in a new statement (new snapshot) now that the row lock blocks new references, and
      // make sure no other row shares the blob.
      const stillOrphan = await client.query<{ orphan: boolean }>(
        `SELECT (${unreferencedSql}) AND ${BLOB_NOT_SHARED_SQL} AS "orphan"
         FROM image_asset ia
         WHERE ia.image_id = $1`,
        [imageId]
      );
      if (stillOrphan.rows[0]?.orphan !== true) return "skipped";

      let missing = false;
      try {
        missing = !(await deps.deleteBlob(asset.storageUrl));
        blobDeleted = true;
        if (asset.thumbUrl && isSweepableUserMediaUrl(asset.thumbUrl, asset.ownerId)) {
          await deps.deleteBlob(asset.thumbUrl);
        }
      } catch (error) {
        deps.warn?.(`[orphan-media-sweep] Blob delete failed for image ${imageId}`, error);
        return "failed";
      }

      await client.query(
        `DELETE FROM image_asset
         WHERE image_id = $1
           AND owner_type = 'user'`,
        [imageId]
      );
      return missing ? "blobMissing" : "deleted";
    });
  } catch (error) {
    deps.warn?.(
      `[orphan-media-sweep] Row delete failed for image ${imageId}${blobDeleted ? " (blob already deleted; retried next run)" : ""}`,
      error
    );
    return "failed";
  }
}

/**
 * Delete unreferenced owner-scoped media past the grace period, oldest id first, up to
 * `config.maxPerRun` candidates. Per-asset failures are counted, never thrown; a failure to read
 * the catalog or scan candidates throws.
 */
export async function sweepOrphanedUserMedia(
  deps: OrphanMediaSweepDeps,
  config: OrphanMediaSweepConfig
): Promise<OrphanMediaSweepResult> {
  const references = await loadImageAssetReferences(deps);
  const unreferencedSql = buildUnreferencedSql(references);
  const candidateSql = buildCandidateSql(references);
  const urlPattern = userMediaUrlLikePrefix(userMediaContainer());

  const result: OrphanMediaSweepResult = {
    scanned: 0,
    deleted: 0,
    blobMissing: 0,
    failed: 0,
    skipped: 0,
    truncated: false,
  };

  let cursor = "0";
  while (result.scanned < config.maxPerRun) {
    const limit = Math.min(config.batchSize, config.maxPerRun - result.scanned);
    const page = await deps.query<{ imageId: string }>(candidateSql, [config.graceSeconds, cursor, limit, urlPattern]);
    if (page.rows.length === 0) break;

    for (const { imageId } of page.rows) {
      result.scanned += 1;
      const outcome = await sweepCandidate(deps, imageId, unreferencedSql, config.graceSeconds);
      if (outcome === "blobMissing") {
        result.deleted += 1;
        result.blobMissing += 1;
      } else {
        result[outcome] += 1;
      }
    }

    cursor = page.rows[page.rows.length - 1].imageId;
    if (page.rows.length < limit) break;
    if (result.scanned >= config.maxPerRun) result.truncated = true;
  }

  deps.log?.(
    `[orphan-media-sweep] scanned=${result.scanned} deleted=${result.deleted} blobMissing=${result.blobMissing} ` +
      `failed=${result.failed} skipped=${result.skipped} truncated=${result.truncated}`
  );
  return result;
}

// ---------------------------------------------------------------------------
// Blobs without a row (#539)
// ---------------------------------------------------------------------------

/**
 * `$1` LIKE pattern from `userMediaFolderLikePattern` → the blob URLs of every `image_asset` row
 * (any owner, any owner type) stored in that folder of the private media container.
 */
export const SELECT_FOLDER_ASSET_URLS_SQL = `
  SELECT ia.storage_url AS "storageUrl", ia.thumb_url AS "thumbUrl"
  FROM image_asset ia
  WHERE ia.storage_url ILIKE $1
     OR ia.thumb_url ILIKE $1`;

/** `$1` candidate ids → the ones that have an account. */
export const SELECT_EXISTING_USER_IDS_SQL = `
  SELECT user_id::text AS "userId"
  FROM app_user
  WHERE user_id = ANY($1::bigint[])`;

/**
 * Folder of the private media container that holds one marker blob per deleted account, named
 * `deleted-accounts/{userId}`. Account deletion writes the marker inside its transaction, before
 * the account row goes, so every committed deletion has one; it is removed once the account's
 * folder holds no rowless blob. The marker is the only thing that lets the sweep delete a blob that
 * has no row: "this id has no account row" is not enough on its own, because a database that was
 * restored, or that belongs to another environment than the storage account, has no row for a
 * user who is very much alive.
 */
export const DELETED_ACCOUNT_MARKER_FOLDER = "deleted-accounts";

/** Blob name of the marker for one account. */
export function deletedAccountMarkerName(userId: number): string {
  return `${DELETED_ACCOUNT_MARKER_FOLDER}/${userId}`;
}

/** The account id a marker blob name stands for, or null when the name is not a marker. */
export function parseDeletedAccountMarkerName(name: string): number | null {
  const match = /^deleted-accounts\/([1-9]\d{0,15})$/.exec(name);
  if (!match) return null;
  const id = Number(match[1]);
  return isOwnerId(id) ? id : null;
}

/** Most marked folders cleaned in one sweep run; the rest wait for the next run. */
export const DELETED_ACCOUNT_SWEEP_MAX_FOLDERS = 25;

/** `%/<container>/<ownerId>/%`: every blob URL in one owner's folder. */
export function userMediaFolderLikePattern(container: string, ownerId: number): string {
  return `${userMediaUrlLikePrefix(container)}${ownerId}/%`;
}

function isOwnerId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

export interface RowlessBlobDeps {
  query: Queryable["query"];
  /** Deletes a user-media blob: true when deleted, false when it did not exist (404). */
  deleteBlob(storageUrl: string): Promise<boolean>;
  /** Blobs under `prefix` in the private media container, or null when storage is not configured. */
  listBlobs(prefix: string): Promise<Array<{ name: string; url: string }> | null>;
  warn?: (message: string, error: unknown) => void;
}

export interface RowlessBlobResult {
  /** False when the folder could not be listed or its rows could not be read: nothing was deleted. */
  checked: boolean;
  /** Blobs with no `image_asset` row that were deleted. */
  deleted: number;
  /** Blobs left alone because an `image_asset` row still names them. */
  keptWithRow: number;
  /** URLs of rowless blobs whose delete failed. */
  failedUrls: string[];
}

/**
 * Delete the blobs under `{ownerId}/` in the private media container that no `image_asset` row
 * names (by `storage_url` or `thumb_url`). A blob with a row is never touched here: its row decides
 * what happens to it (account deletion, or the row sweep above). Never throws; when the folder
 * cannot be listed or the rows cannot be read, nothing is deleted.
 *
 * The caller must have established that `ownerId` has no account and was deleted on purpose (the
 * deletion request itself, or its marker). Messages never name the folder (it is a user id and
 * they can reach telemetry).
 */
export async function deleteRowlessBlobsInFolder(deps: RowlessBlobDeps, ownerId: number): Promise<RowlessBlobResult> {
  const result: RowlessBlobResult = { checked: false, deleted: 0, keptWithRow: 0, failedUrls: [] };
  if (!isOwnerId(ownerId)) return result;

  let listed: Array<{ name: string; url: string }> | null;
  const withRow = new Set<string>();
  try {
    listed = await deps.listBlobs(`${ownerId}/`);
    if (listed === null) return result;
    if (listed.length > 0) {
      const rows = await deps.query<{ storageUrl: string | null; thumbUrl: string | null }>(SELECT_FOLDER_ASSET_URLS_SQL, [
        userMediaFolderLikePattern(userMediaContainer(), ownerId),
      ]);
      for (const row of rows.rows) {
        for (const url of [row.storageUrl, row.thumbUrl]) {
          if (typeof url === "string" && isUserMediaStorageUrl(url)) withRow.add(storageUrlBlobName(url));
        }
      }
    }
  } catch (error) {
    deps.warn?.("[orphan-media-sweep] Could not read a media folder", error);
    return result;
  }
  result.checked = true;

  for (const blob of listed) {
    if (!isSweepableUserMediaUrl(blob.url, ownerId)) continue;
    if (withRow.has(blob.name) || withRow.has(storageUrlBlobName(blob.url))) {
      result.keptWithRow += 1;
      continue;
    }
    try {
      if (await deps.deleteBlob(blob.url)) result.deleted += 1;
    } catch (error) {
      result.failedUrls.push(blob.url);
      deps.warn?.("[orphan-media-sweep] Blob delete failed in a media folder", error);
    }
  }
  return result;
}

export interface DeletedAccountSweepDeps extends RowlessBlobDeps {
  log?: (message: string) => void;
}

export interface DeletedAccountSweepResult {
  /** Marker blobs found. */
  markers: number;
  /** Of those, markers whose account still exists (a deletion that rolled back): left alone. */
  accountExists: number;
  /** Marked folders read in this run (at most `DELETED_ACCOUNT_SWEEP_MAX_FOLDERS`). */
  foldersChecked: number;
  blobsDeleted: number;
  blobsFailed: number;
  blobsKeptWithRow: number;
  /** Markers removed because their folder holds no rowless blob any more. */
  markersCleared: number;
  /** True when marked folders were left for the next run. */
  truncated: boolean;
}

/**
 * Remove an account's deletion marker. Called once its folder was read and no rowless blob is left
 * in it. Never throws: a marker that stays is read again by the next sweep run.
 */
export async function clearDeletedAccountMarker(
  deps: Pick<RowlessBlobDeps, "deleteBlob" | "warn">,
  markerUrl: string
): Promise<boolean> {
  if (!isUserMediaStorageUrl(markerUrl) || parseDeletedAccountMarkerName(storageUrlBlobName(markerUrl)) === null) {
    return false;
  }
  try {
    await deps.deleteBlob(markerUrl);
    return true;
  } catch (error) {
    deps.warn?.("[orphan-media-sweep] Could not remove a deletion marker", error);
    return false;
  }
}

/**
 * The durable retry for account deletion (#539): for each deletion marker whose account has no
 * `app_user` row, delete the blobs in that account's `{id}/` folder that have no `image_asset`
 * row, then remove the marker. Account deletion does this itself right after its commit; this
 * pass picks up what that could not finish (the host stopped, the folder could not be listed, a
 * blob delete failed).
 *
 * Safety rules, on top of `deleteRowlessBlobsInFolder`:
 * - A folder is cleaned only when it has a marker, which only a deletion request writes. A folder
 *   without one is never touched, whatever the database says about its id.
 * - A marker whose account exists is left alone and nothing is cleaned for it: the deletion rolled
 *   back, or this database is not the one the deletion ran against.
 * - Accounts are looked up after the markers are listed, and ids are never reused, so a folder
 *   seen here with a marker and no account never gets new uploads.
 * - At most `DELETED_ACCOUNT_SWEEP_MAX_FOLDERS` folders a run. A finished folder loses its marker,
 *   so it does not take a place in the next run.
 *
 * Throws when the markers cannot be listed or the accounts cannot be read (nothing is deleted).
 */
export async function sweepDeletedAccountFolders(deps: DeletedAccountSweepDeps): Promise<DeletedAccountSweepResult> {
  const result: DeletedAccountSweepResult = {
    markers: 0,
    accountExists: 0,
    foldersChecked: 0,
    blobsDeleted: 0,
    blobsFailed: 0,
    blobsKeptWithRow: 0,
    markersCleared: 0,
    truncated: false,
  };

  const listed = await deps.listBlobs(`${DELETED_ACCOUNT_MARKER_FOLDER}/`);
  if (listed === null) return result;
  const markerUrls = new Map<number, string>();
  for (const blob of listed) {
    const id = parseDeletedAccountMarkerName(blob.name);
    if (id !== null) markerUrls.set(id, blob.url);
  }
  const ids = [...markerUrls.keys()].sort((a, b) => a - b);
  result.markers = ids.length;
  if (ids.length === 0) return result;

  const existing = new Set<number>();
  for (let start = 0; start < ids.length; start += 1_000) {
    const page = await deps.query<{ userId: string }>(SELECT_EXISTING_USER_IDS_SQL, [ids.slice(start, start + 1_000)]);
    for (const row of page.rows) existing.add(Number(row.userId));
  }
  const gone = ids.filter((id) => !existing.has(id));
  result.accountExists = ids.length - gone.length;
  result.truncated = gone.length > DELETED_ACCOUNT_SWEEP_MAX_FOLDERS;

  for (const ownerId of gone.slice(0, DELETED_ACCOUNT_SWEEP_MAX_FOLDERS)) {
    const folder = await deleteRowlessBlobsInFolder(deps, ownerId);
    result.blobsDeleted += folder.deleted;
    result.blobsFailed += folder.failedUrls.length;
    result.blobsKeptWithRow += folder.keptWithRow;
    if (!folder.checked) continue;
    result.foldersChecked += 1;
    if (folder.failedUrls.length === 0 && (await clearDeletedAccountMarker(deps, markerUrls.get(ownerId) as string))) {
      result.markersCleared += 1;
    }
  }

  deps.log?.(
    `[orphan-media-sweep] deleted-account folders: markers=${result.markers} accountExists=${result.accountExists} ` +
      `checked=${result.foldersChecked} blobsDeleted=${result.blobsDeleted} blobsFailed=${result.blobsFailed} ` +
      `blobsKeptWithRow=${result.blobsKeptWithRow} markersCleared=${result.markersCleared} truncated=${result.truncated}`
  );
  return result;
}
