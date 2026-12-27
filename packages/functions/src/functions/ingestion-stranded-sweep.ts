import { InvocationContext, Timer } from "@azure/functions";
import { failTimerRun, registerTimer } from "../lib/background-functions";
import { query } from "../lib/db";
import { isFeatureEnabled } from "../lib/feature-flags";
import { enqueueIngestionContinuation } from "../lib/ingestion-continuation";
import { failStrandedIngestionJob, recoverStrandedIngestionJob } from "../lib/ingestion-repo";
import {
  getStrandedAfterMinutes,
  recoverStrandedJobs,
  strandedSweepSchedule,
  type StrandedJobsDeps,
} from "../lib/ingestion-stranded";
import { trackEvent, trackException } from "../lib/telemetry";

/** The real dependencies, shared with the admin endpoint (`ingestion-jobs-admin.ts`). */
export function strandedJobsDeps(): StrandedJobsDeps {
  return {
    query,
    recoverJob: recoverStrandedIngestionJob,
    failJob: failStrandedIngestionJob,
    enqueue: enqueueIngestionContinuation,
    strandedAfterMinutes: getStrandedAfterMinutes(),
  };
}

export interface StrandedSweepDeps {
  isEnabled: () => boolean;
  recover: () => ReturnType<typeof recoverStrandedJobs>;
  trackEvent: typeof trackEvent;
  trackException: typeof trackException;
}

const defaultDeps: StrandedSweepDeps = {
  isEnabled: () => isFeatureEnabled("ingestionStrandedSweep"),
  recover: () => recoverStrandedJobs(strandedJobsDeps()),
  trackEvent,
  trackException,
};

/**
 * Timer (#630): recover ingestion jobs left `running` with nothing to finish them (rule in
 * `lib/ingestion-stranded.ts`). Does nothing unless `INGESTION_STRANDED_SWEEP_ENABLED` is exactly
 * `true`. Emits `ingestion.stranded_sweep` with the counts; a job it fails also emits
 * `ingestion.job_failed`, which the failure alert watches. A job it could not recover ends the run as failed.
 */
export async function runStrandedSweep(
  _timer: Timer,
  context: InvocationContext,
  deps: StrandedSweepDeps = defaultDeps
): Promise<void> {
  if (!deps.isEnabled()) {
    context.log("[ingestion-stranded-sweep] INGESTION_STRANDED_SWEEP_ENABLED is off; nothing checked");
    return;
  }
  const problems: unknown[] = [];
  try {
    const report = await deps.recover();
    for (const job of report.jobs) {
      context.warn(`[ingestion-stranded-sweep] Job ${job.jobId} (${job.source}) ${job.action}: ${job.reason}`);
    }
    for (const failure of report.errors) {
      context.error(`[ingestion-stranded-sweep] Job ${failure.jobId} could not be recovered: ${failure.error}`);
    }
    deps.trackEvent("ingestion.stranded_sweep", {
      scanned: report.scanned,
      stranded: report.jobs.length,
      handedToPoller: report.handedToPoller,
      requeued: report.requeued,
      failed: report.failed,
      movedOn: report.movedOn,
      errors: report.errors.length,
      strandedAfterMinutes: report.strandedAfterMinutes,
    });
    if (report.errors.length > 0) problems.push(`could not recover job ${report.errors.map(({ jobId }) => jobId).join(", ")}`);
  } catch (error) {
    context.error("[ingestion-stranded-sweep] Run failed", error);
    deps.trackEvent("ingestion.stranded_sweep_failed");
    deps.trackException(error, { area: "ingestion-stranded", stage: "sweep" });
    problems.push(error);
  }
  failTimerRun("ingestion-stranded-sweep", problems);
}

registerTimer("ingestion-stranded-sweep", {
  schedule: strandedSweepSchedule(),
  runOnStartup: false,
  handler: (timer, context) => runStrandedSweep(timer, context),
});
