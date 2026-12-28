import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CaptureUndoResponse } from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { isValidUuid } from "../lib/capture-session";
import { undoCaptureSave } from "../lib/capture-undo";
import { transaction } from "../lib/db";
import { retryDeadlocks } from "../lib/deadlocks";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { readJsonObject, RequestBodyError } from "../lib/request-body";
import { trackEvent } from "../lib/telemetry";
import { invalidateCatalogCaches } from "./polishes";

const MAX_BODY_BYTES = 1024;

/**
 * POST /api/capture/{captureId}/undo — take back what the caller's scan saved (`lib/capture-undo.ts`).
 * Safe to send again: a repeat gets the first one's answer and changes nothing. The body is optional;
 * `takeOneBottle: true` still takes one bottle off a polish that was changed since the scan counted it;
 * `pendingSaveId` names a save without an answer, which is refused if it still arrives.
 */
async function undoCapture(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/undo");
  const captureId = request.params.captureId;
  if (!captureId || !isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }
  try {
    // A client that knows only the exact undo sends no body.
    const { takeOneBottle = false, pendingSaveId }: { takeOneBottle?: unknown; pendingSaveId?: unknown } = request.headers.get("content-type")?.includes("json")
      ? await readJsonObject(request, MAX_BODY_BYTES)
      : {};
    if (typeof takeOneBottle !== "boolean") {
      return { status: 400, jsonBody: { error: "takeOneBottle must be true or false" } };
    }
    if (pendingSaveId !== undefined && (typeof pendingSaveId !== "string" || !isValidUuid(pendingSaveId))) {
      return { status: 400, jsonBody: { error: "pendingSaveId must be a valid UUID" } };
    }
    const result = await retryDeadlocks(() =>
      transaction((client) => undoCaptureSave(client, { userId, captureId, takeOneBottle, pendingSaveId }))
    );
    switch (result.kind) {
      case "not_found":
        return { status: 404, jsonBody: { error: "Capture session not found" } };
      case "nothing":
        return { status: 409, jsonBody: { error: "There is nothing to undo for that scan.", code: "nothing_to_undo" } };
      case "changed":
        return {
          status: 409,
          jsonBody: {
            error: result.details
              ? "That polish has your own notes, rating or other details on it, so it was left as it is."
              : "That polish was changed after it was saved, so it was left as it is.",
            code: "changed_since",
          },
        };
      case "undone": {
        const shadeId = Number(result.shadeId);
        await invalidatePolishCachesForUser(userId, [shadeId]);
        if (result.shadeDeleted) await invalidateCatalogCaches([shadeId]);
        if (result.now) {
          trackEvent("capture.save_undone", {
            captureId,
            restored: result.restored?.status ?? "none",
            shadeDeleted: result.shadeDeleted,
          });
        }
        const response: CaptureUndoResponse = {
          captureId,
          shadeId: result.shadeId,
          restored: result.restored,
          shadeDeleted: result.shadeDeleted,
        };
        return { status: 200, jsonBody: response };
      }
    }
  } catch (error: any) {
    if (error instanceof RequestBodyError) return { status: error.status, jsonBody: { error: error.message } };
    return internalServerError(context, error, "Failed to undo", "capture.undo");
  }
}

app.http("capture-undo", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/undo",
  handler: withCors(withAuth(undoCapture)),
});
