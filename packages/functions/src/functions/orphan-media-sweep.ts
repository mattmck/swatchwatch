import { app, InvocationContext, Timer } from "@azure/functions";
import {
  deleteBlobFromStorageUrl,
  listUserMediaBlobs,
  userMediaContainer,
  withoutStorageResponseBody,
} from "../lib/blob-storage";
import { query, transaction } from "../lib/db";
import {
  getOrphanMediaSweepConfig,
  orphanMediaSweepSchedule,
  sweepDeletedAccountFolders,
  sweepOrphanedUserMedia,
} from "../lib/orphan-media-sweep";
import { trackEvent, trackException, trackMetric } from "../lib/telemetry";

/**
 * Timer: delete orphaned owner-scoped media (#319). See `lib/orphan-media-sweep.ts` for the rules.
 * Emits `orphan_media_sweep.completed` (counts as properties) plus one `orphan_media_sweep.<count>`
 * metric per count, or `orphan_media_sweep.failed` when the run could not start or scan.
 *
 * Then the deleted-account pass (#539): blobs with no row in the folder of an account that was
 * deleted through `DELETE /api/account` (it left a marker blob) and no longer exists, which is
 * what account deletion could not finish. It emits `orphan_media_sweep.deleted_accounts` (counts
 * only) or `orphan_media_sweep.deleted_accounts_failed`, and a failure there never affects the row
 * sweep's result.
 */
export async function runOrphanMediaSweep(_timer: Timer, context: InvocationContext): Promise<void> {
  const config = getOrphanMediaSweepConfig();
  try {
    if (!process.env.AZURE_STORAGE_CONNECTION?.trim()) {
      context.warn("[orphan-media-sweep] AZURE_STORAGE_CONNECTION is not set; skipping sweep");
      trackEvent("orphan_media_sweep.skipped", { reason: "storage_not_configured" });
      return;
    }
    // Resolved once per run; throws when USER_MEDIA_CONTAINER equals the catalog container.
    const mediaContainer = userMediaContainer();

    const result = await sweepOrphanedUserMedia(
      {
        query,
        transaction,
        deleteBlob: (storageUrl) =>
          deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        log: (message) => context.log(message),
        warn: (message, error) => {
          context.warn(`${message}: ${error instanceof Error ? error.message : String(error)}`);
          trackException(error, { area: "orphan-media-sweep", stage: "asset" });
        },
      },
      config
    );

    trackEvent("orphan_media_sweep.completed", { ...result, ...config });
    for (const name of ["scanned", "deleted", "blobMissing", "failed", "skipped"] as const) {
      trackMetric(`orphan_media_sweep.${name}`, result[name]);
    }

    try {
      const folders = await sweepDeletedAccountFolders({
        query,
        deleteBlob: (storageUrl) =>
          deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        listBlobs: listUserMediaBlobs,
        log: (message) => context.log(message),
        warn: (message, error) => {
          // Storage errors can echo the blob path, which starts with a user id.
          const safe = withoutStorageResponseBody(error);
          context.warn(`${message}: ${safe.message}`);
          trackException(safe, { area: "orphan-media-sweep", stage: "deleted-account-folder" });
        },
      });
      trackEvent("orphan_media_sweep.deleted_accounts", { ...folders });
    } catch (error) {
      const safe = withoutStorageResponseBody(error);
      context.error(`[orphan-media-sweep] Deleted-account pass failed: ${safe.message}`);
      trackEvent("orphan_media_sweep.deleted_accounts_failed");
      trackException(safe, { area: "orphan-media-sweep", stage: "deleted-account-folders" });
    }
  } catch (error) {
    context.error("[orphan-media-sweep] Sweep failed", error);
    trackEvent("orphan_media_sweep.failed");
    trackException(error, { area: "orphan-media-sweep", stage: "run" });
  }
}

app.timer("orphan-media-sweep", {
  schedule: orphanMediaSweepSchedule(),
  runOnStartup: false,
  handler: runOrphanMediaSweep,
});
