import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { withAdmin } from "../lib/auth";
import { closeStaleCaptureSessionsBatch, parseCloseCaptureSessionsBody } from "../lib/capture-session-close";
import { query } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { trackEvent } from "../lib/telemetry";

/**
 * POST /api/capture-admin/sessions/backfill — record an outcome on capture sessions left open for
 * more than a day (rule in `lib/capture-session-close.ts`; the hourly timer applies the same one).
 *
 * Admin-only. Dry run unless the body says `"dryRun": false`. Keyset-paginated: `limit` sessions
 * (default 500, max 2000) after `afterCaptureSessionId`; repeat with `nextAfterCaptureSessionId`
 * until it is null (the admin Backfills tab loops).
 */
export async function backfillCaptureSessions(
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
  const parsed = parseCloseCaptureSessionsBody(rawBody);
  if (typeof parsed === "string") {
    return { status: 400, jsonBody: { error: parsed } };
  }

  try {
    const report = await closeStaleCaptureSessionsBatch({ query }, parsed);
    context.log(
      `[capture-sessions-admin] after=${parsed.afterCaptureSessionId} dryRun=${parsed.dryRun} scanned=${report.scanned} closed=${report.closed}`
    );
    trackEvent("capture_sessions_backfill.batch", {
      dryRun: String(parsed.dryRun),
      scanned: String(report.scanned),
      closed: String(report.closed),
    });
    return { status: 200, jsonBody: report };
  } catch (error) {
    return internalServerError(context, error, "Capture session backfill batch failed", "capture-sessions-admin.backfill");
  }
}

app.http("capture-admin-sessions-backfill", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture-admin/sessions/backfill",
  handler: withCors(withAdmin(async (request, context) => backfillCaptureSessions(request, context))),
});
