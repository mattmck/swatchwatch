import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { parseStrandedJobsBody, recoverStrandedJobsBatch } from "../lib/ingestion-stranded";
import { trackEvent } from "../lib/telemetry";
import { strandedJobsDeps } from "./ingestion-stranded-sweep";

/**
 * POST /api/ingestion-admin/stranded-jobs/backfill — recover ingestion jobs left `running` with
 * nothing to finish them (rule in `lib/ingestion-stranded.ts`; the `ingestion-stranded-sweep` timer
 * applies the same one). Works whether or not the timer is switched on.
 *
 * Admin-only. Dry run unless the body says `"dryRun": false`: `jobs` lists each stranded job, its
 * age and the planned action, `leftAlone` the older running jobs that are not stranded.
 * Keyset-paginated: `limit` jobs (default 50, max 200) after `afterJobId`; repeat with
 * `nextAfterJobId` until it is null.
 */
export async function recoverStrandedIngestionJobs(
  request: HttpRequest,
  context: InvocationContext
): Promise<HttpResponseInit> {
  let rawBody: unknown = {};
  try {
    const text = await request.text();
    rawBody = text.trim() ? JSON.parse(text) : {};
  } catch {
    return { status: 400, jsonBody: { error: "Request body must be valid JSON" } };
  }
  const parsed = parseStrandedJobsBody(rawBody);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const report = await recoverStrandedJobsBatch(strandedJobsDeps(), parsed);
    context.log(
      `[ingestion-jobs-admin] stranded after=${parsed.afterJobId} dryRun=${parsed.dryRun} scanned=${report.scanned} stranded=${report.jobs.length}`
    );
    trackEvent("ingestion.stranded_backfill.batch", {
      dryRun: String(parsed.dryRun),
      scanned: report.scanned,
      stranded: report.jobs.length,
      handedToPoller: report.handedToPoller,
      requeued: report.requeued,
      failed: report.failed,
      movedOn: report.movedOn,
      errors: report.errors.length,
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    return internalServerError(context, error, "Stranded job recovery batch failed", "ingestion-jobs-admin.stranded");
  }
}

app.http("ingestion-admin-stranded-jobs", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "ingestion-admin/stranded-jobs/backfill",
  handler: withCors(withAdmin(async (request, context) => recoverStrandedIngestionJobs(request, context))),
});
