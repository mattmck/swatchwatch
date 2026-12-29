import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CaptureAutoAddRequest } from "swatchwatch-shared";
import { withAuth, type AuthResult } from "../lib/auth";
import { AutoAddOffError, AutoAddRefusedError, autoAddScan, undoAutoAdd } from "../lib/capture-auto-add";
import { reportScanEnded } from "../lib/capture-failure";
import { takeBackReviewSave } from "../lib/capture-review-save";
import { CaptureSessionNotFoundError, CaptureSessionStateError, isValidUuid } from "../lib/capture-session";
import { transaction } from "../lib/db";
import { retryDeadlocks } from "../lib/deadlocks";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { readScanPlace, storagePlaceAnswer } from "../lib/storage-places-http";
import { evaluateFeatures, loadFeatureRows } from "../lib/user-features";

/**
 * Inventory mode (#533): `POST /api/capture/{captureId}/auto-add` puts the polish the session's check
 * matched with confidence in the collection without a tap, `DELETE` takes that back
 * (`lib/capture-auto-add.ts`). `POST /api/capture/{captureId}/take-back` puts a polish back as it was
 * before a save of the review pass (`lib/capture-review-save.ts`).
 *
 * The add needs the feature `inventoryMode` for this caller, whatever the client believes. The other
 * two do not: turning the feature off must not strand what it did.
 */
type Handler = (request: HttpRequest, context: InvocationContext, userId: number, auth?: AuthResult) => Promise<HttpResponseInit>;

/** Checks the capture id and answers the errors all of these share. */
function onCapture(
  operation: string,
  run: (captureId: string, request: HttpRequest, userId: number, auth?: AuthResult) => Promise<HttpResponseInit>
): Handler {
  return async (request, context, userId, auth) => {
    context.log(`${request.method} /api/capture/{captureId} (${operation})`);
    const captureId = request.params.captureId;
    if (!captureId || !isValidUuid(captureId)) {
      return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
    }
    try {
      return await run(captureId, request, userId, auth);
    } catch (error: unknown) {
      if (error instanceof CaptureSessionNotFoundError) {
        return { status: 404, jsonBody: { error: "Capture session not found" } };
      }
      if (error instanceof CaptureSessionStateError) {
        return { status: 409, jsonBody: { error: "Cannot add from a cancelled session" } };
      }
      if (error instanceof AutoAddRefusedError) {
        return { status: 409, jsonBody: { error: error.message, code: error.code } };
      }
      const placeAnswer = storagePlaceAnswer(error);
      if (placeAnswer) return placeAnswer;
      if (error instanceof AutoAddOffError) return { status: 403, jsonBody: { error: error.message } };
      return internalServerError(context, error, "Failed to save the scan", operation);
    }
  };
}

const jsonBody = async <T>(request: HttpRequest) => ((await request.json().catch(() => null)) ?? {}) as Partial<T>;

const autoAdd = onCapture("capture.autoAdd", async (captureId, request, userId, auth) => {
  if (request.method === "DELETE") {
    const { response, shadeId } = await transaction((client) => undoAutoAdd(client, { userId, captureId }));
    if (shadeId !== null) await invalidatePolishCachesForUser(userId, [shadeId]);
    return { status: 200, jsonBody: response };
  }
  const { shadeId: requested, storagePlaceId } = await jsonBody<CaptureAutoAddRequest>(request);
  const placeId = readScanPlace(storagePlaceId);
  const shadeId = /^\d{1,15}$/.test(String(requested ?? "")) ? Number(requested) : 0;
  if (shadeId <= 0) return { status: 400, jsonBody: { error: "shadeId is required" } };
  const available = evaluateFeatures(await loadFeatureRows(), { userId, role: auth?.role ?? "user" }).inventoryMode;
  const { response, ended } = await transaction((client) =>
    autoAddScan(client, { userId, captureId, shadeId, available, storagePlaceId: placeId })
  );
  reportScanEnded(ended);
  if (response.result === "added") await invalidatePolishCachesForUser(userId, [shadeId]);
  return { status: 200, jsonBody: response };
});

const takeBack = onCapture("capture.takeBack", async (captureId, request, userId) => {
  const { saveId } = await jsonBody<{ saveId: string }>(request);
  if (typeof saveId !== "string" || !isValidUuid(saveId)) {
    return { status: 400, jsonBody: { error: "saveId must be a valid UUID" } };
  }
  const { response, shadeId } = await retryDeadlocks(() =>
    transaction((client) => takeBackReviewSave(client, { userId, captureId, saveId }))
  );
  if (shadeId !== null) await invalidatePolishCachesForUser(userId, [shadeId]);
  return { status: 200, jsonBody: response };
});

app.http("capture-auto-add", {
  methods: ["POST", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/auto-add",
  handler: withCors(withAuth(autoAdd)),
});

app.http("capture-take-back", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/take-back",
  handler: withCors(withAuth(takeBack)),
});
