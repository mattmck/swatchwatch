/**
 * What the two routes that delete an account share around `deleteAccountRows`
 * (`lib/account-deletion.ts`): `DELETE /api/account` (#539) and `DELETE /api/users-admin/{id}`
 * (#1214). Everything here runs outside the deletion's transaction.
 */
import type { InvocationContext } from "@azure/functions";
import {
  deleteUserMedia,
  LOCK_ACCOUNT_SQL,
  type UserMediaAsset,
  type UserMediaDeleteResult,
} from "./account-deletion";
import { deleteBlobFromStorageUrl, userMediaContainer, withoutStorageResponseBody } from "./blob-storage";
import { cacheDeleteByPrefix } from "./cache";
import { query } from "./db";
import { invalidatePolishCachesForUser } from "./polish-cache";
import { trackException } from "./telemetry";

const NO_MEDIA: UserMediaDeleteResult = {
  assetsDeleted: 0,
  assetsFailed: 0,
  blobsRemaining: 0,
};

const ACCOUNT_CHECK_TIMEOUT_MS = 5_000;

/**
 * After a failed transaction call: is the account row still there? Reads it with the same
 * `FOR UPDATE` as the deletion, so the read waits for a commit that is still being applied
 * instead of seeing the row just before it goes. `null` when it cannot tell in time.
 */
export async function accountRowStillThere(userId: number): Promise<boolean | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const check = query(LOCK_ACCOUNT_SQL, [userId]).then(
      (result): boolean | null => result.rows.length > 0,
      (): boolean | null => null
    );
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ACCOUNT_CHECK_TIMEOUT_MS);
    });
    return await Promise.race([check, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Best effort: the deleted user's cached responses must not outlive the account. */
export async function dropDeletedAccountCaches(context: InvocationContext, userId: number): Promise<void> {
  try {
    await Promise.all([
      invalidatePolishCachesForUser(userId),
      cacheDeleteByPrefix(`polishes:detail:u:${userId}:`),
    ]);
  } catch (error) {
    context.warn("[account.delete] Cache invalidation failed", error);
  }
}

/**
 * Phase 2, after the commit: the deleted account's private photos (`deleteUserMedia`), with the
 * real storage behind it. Never throws: the account is already gone, so nothing here may turn the
 * answer into an error. What could not be deleted is counted and left to the orphan-media sweep.
 */
export async function deleteDeletedAccountMedia(
  context: InvocationContext,
  userId: number,
  media: readonly UserMediaAsset[]
): Promise<UserMediaDeleteResult> {
  try {
    const mediaContainer = userMediaContainer();
    return await deleteUserMedia(
      {
        query,
        deleteBlob: (storageUrl) => deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        warn: (message, error) => {
          // Storage errors can echo the blob path, which starts with the user id.
          const safe = withoutStorageResponseBody(error);
          context.warn(`${message}: ${safe.message}`);
          trackException(safe, { area: "account-deletion", stage: "media" });
        },
      },
      userId,
      media
    );
  } catch (error) {
    const safe = withoutStorageResponseBody(error);
    context.warn(`[account.delete] Media cleanup failed: ${safe.message}`);
    trackException(safe, { area: "account-deletion", stage: "media" });
    const urls = media.flatMap((asset) => [asset.storageUrl, asset.thumbUrl].filter(Boolean));
    return { ...NO_MEDIA, assetsFailed: media.length, blobsRemaining: new Set(urls).size };
  }
}
