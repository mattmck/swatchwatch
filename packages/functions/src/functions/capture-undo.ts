import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CaptureUndoResponse } from "swatchwatch-shared";
import { withAuth } from "../lib/auth";
import { isValidUuid } from "../lib/capture-session";
import { undoCaptureSave } from "../lib/capture-undo";
import { transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { trackEvent } from "../lib/telemetry";
import { invalidateCatalogCaches } from "./polishes";

/**
 * POST /api/capture/{captureId}/undo — take back what the caller's scan saved (`lib/capture-undo.ts`).
 * Safe to send again: a repeat gets the first one's answer and changes nothing.
 */
async function undoCapture(request: HttpRequest, context: InvocationContext, userId: number): Promise<HttpResponseInit> {
  context.log("POST /api/capture/{captureId}/undo");
  const captureId = request.params.captureId;
  if (!captureId || !isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }
  try {
    const result = await transaction((client) => undoCaptureSave(client, { userId, captureId }));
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
    return internalServerError(context, error, "Failed to undo", "capture.undo");
  }
}

app.http("capture-undo", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/undo",
  handler: withCors(withAuth(undoCapture)),
});
