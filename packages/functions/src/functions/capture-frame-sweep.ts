import { InvocationContext, Timer } from "@azure/functions";
import { failTimerRun, registerTimer } from "../lib/background-functions";
import { deleteBlobFromStorageUrl, userMediaContainer } from "../lib/blob-storage";
import { getCaptureFrameSweepConfig, captureFrameSweepSchedule, sweepExpiredCaptureFrames } from "../lib/capture-frame-sweep";
import { pruneCaptureFrameAttempts } from "../lib/capture-rate-limit";
import { closeStaleCaptureSessions } from "../lib/capture-session-close";
import { query } from "../lib/db";
import { trackEvent, trackException, trackMetric } from "../lib/telemetry";

/**
 * Timer: release capture frame blobs older than the retention window (Bottle Flow slice A). See
 * `lib/capture-frame-sweep.ts` for the rules. Runs whether or not `BOTTLE_CAPTURE_ENABLED` is on,
 * so frames stored before the flag was switched off are still released. Emits
 * `capture_frame_sweep.completed` (counts as properties) plus one `capture_frame_sweep.<count>`
 * metric per count, or `capture_frame_sweep.failed` when the run could not start or scan.
 *
 * It also clears the frame cap's ledger (#568): `capture_frame_attempt` rows older than a day,
 * left by users who have not scanned since (`capture_frame_sweep.attemptsPruned` metric). That
 * step needs no storage account and its failure does not stop the blob sweep. The same goes for
 * closing the sessions nobody finished (#606, `lib/capture-session-close.ts`,
 * `capture_frame_sweep.sessionsClosed` metric).
 */
export async function runCaptureFrameSweep(_timer: Timer, context: InvocationContext): Promise<void> {
  // Every step runs, whatever became of the one before; the run then ends as failed if any did.
  const problems: unknown[] = [];
  try {
    const pruned = await pruneCaptureFrameAttempts({ query });
    context.log(`[capture-frame-sweep] removed ${pruned} capture_frame_attempt row(s) older than a day`);
    trackMetric("capture_frame_sweep.attemptsPruned", pruned);
  } catch (error) {
    context.warn(`[capture-frame-sweep] could not prune capture_frame_attempt: ${error instanceof Error ? error.message : String(error)}`);
    trackException(error, { area: "capture-frame-sweep", stage: "attempts" });
    problems.push(error);
  }

  try {
    const closed = await closeStaleCaptureSessions({ query });
    context.log(`[capture-frame-sweep] closed ${closed} capture_session row(s) without activity for a day`);
    trackMetric("capture_frame_sweep.sessionsClosed", closed);
  } catch (error) {
    context.warn(`[capture-frame-sweep] could not close stale capture sessions: ${error instanceof Error ? error.message : String(error)}`);
    trackException(error, { area: "capture-frame-sweep", stage: "sessions" });
    problems.push(error);
  }

  if (!process.env.AZURE_STORAGE_CONNECTION?.trim()) {
    context.warn("[capture-frame-sweep] AZURE_STORAGE_CONNECTION is not set; skipping sweep");
    trackEvent("capture_frame_sweep.skipped", { reason: "storage_not_configured" });
    failTimerRun("capture-frame-sweep", problems);
    return;
  }

  const config = getCaptureFrameSweepConfig();
  try {
    // Resolved once per run; throws when USER_MEDIA_CONTAINER equals the catalog container.
    const mediaContainer = userMediaContainer();

    const result = await sweepExpiredCaptureFrames(
      {
        query,
        deleteBlob: (storageUrl) =>
          deleteBlobFromStorageUrl(storageUrl, { allowedContainers: [mediaContainer] }),
        log: (message) => context.log(message),
        warn: (message, error) => {
          context.warn(`${message}: ${error instanceof Error ? error.message : String(error)}`);
          trackException(error, { area: "capture-frame-sweep", stage: "frame" });
        },
      },
      config
    );

    trackEvent("capture_frame_sweep.completed", { ...result, ...config });
    for (const name of ["scanned", "released", "blobMissing", "failed", "skipped"] as const) {
      trackMetric(`capture_frame_sweep.${name}`, result[name]);
    }
    if (result.failed > 0) problems.push(`${result.failed} frame(s) could not be released`);
  } catch (error) {
    context.error("[capture-frame-sweep] Sweep failed", error);
    trackEvent("capture_frame_sweep.failed");
    trackException(error, { area: "capture-frame-sweep", stage: "run" });
    problems.push(error);
  }
  failTimerRun("capture-frame-sweep", problems);
}

registerTimer("capture-frame-sweep", {
  schedule: captureFrameSweepSchedule(),
  runOnStartup: false,
  handler: runCaptureFrameSweep,
});
