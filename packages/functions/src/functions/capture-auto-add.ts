import { app, HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import type { CaptureAutoAddRequest } from "swatchwatch-shared";
import { withAuth, type AuthResult } from "../lib/auth";
import { autoAddScan, undoAutoAdd } from "../lib/capture-auto-add";
import { reportScanEnded } from "../lib/capture-failure";
import { CaptureSessionNotFoundError, CaptureSessionStateError, isValidUuid } from "../lib/capture-session";
import { transaction } from "../lib/db";
import { internalServerError } from "../lib/errors";
import { withCors } from "../lib/http";
import { invalidatePolishCachesForUser } from "../lib/polish-cache";
import { evaluateFeatures, loadFeatureRows } from "../lib/user-features";
import { getVisibleShade } from "./polishes";

/**
 * Inventory mode (#533): `POST /api/capture/{captureId}/auto-add` puts a confidently matched polish
 * in the collection without a tap, `DELETE` takes that back (`lib/capture-auto-add.ts`).
 *
 * The add needs the feature `inventoryMode` for this caller, whatever the client believes. The undo
 * does not: turning the feature off must not strand what it added.
 */
async function captureAutoAdd(
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  auth?: AuthResult
): Promise<HttpResponseInit> {
  context.log(`${request.method} /api/capture/{captureId}/auto-add`);
  const captureId = request.params.captureId;
  if (!captureId || !isValidUuid(captureId)) {
    return { status: 400, jsonBody: { error: "Capture id must be a valid UUID" } };
  }
  try {
    return request.method === "DELETE"
      ? await undo(userId, captureId)
      : await add(request, userId, auth?.role ?? "user", captureId);
  } catch (error: unknown) {
    if (error instanceof CaptureSessionNotFoundError) {
      return { status: 404, jsonBody: { error: "Capture session not found" } };
    }
    if (error instanceof CaptureSessionStateError) {
      return { status: 409, jsonBody: { error: "Cannot add from a cancelled session" } };
    }
    return internalServerError(context, error, "Failed to save the scan", "capture.autoAdd");
  }
}

async function add(request: HttpRequest, userId: number, role: string, captureId: string): Promise<HttpResponseInit> {
  if (!evaluateFeatures(await loadFeatureRows(), { userId, role }).inventoryMode) {
    return { status: 403, jsonBody: { error: "Inventory mode is not available" } };
  }
  const body = (await request.json().catch(() => null)) as Partial<CaptureAutoAddRequest> | null;
  const shadeId = /^\d{1,15}$/.test(String(body?.shadeId ?? "")) ? Number(body?.shadeId) : 0;
  if (shadeId <= 0) return { status: 400, jsonBody: { error: "shadeId is required" } };
  if (!(await getVisibleShade(shadeId, userId))) {
    return { status: 404, jsonBody: { error: "Polish not found" } };
  }
  const { response, ended } = await transaction((client) => autoAddScan(client, { userId, captureId, shadeId }));
  reportScanEnded(ended);
  if (response.result === "added") await invalidatePolishCachesForUser(userId, [shadeId]);
  return { status: 200, jsonBody: response };
}

async function undo(userId: number, captureId: string): Promise<HttpResponseInit> {
  const { response, shadeId } = await transaction((client) => undoAutoAdd(client, { userId, captureId }));
  if (shadeId !== null) await invalidatePolishCachesForUser(userId, [shadeId]);
  return { status: 200, jsonBody: response };
}

app.http("capture-auto-add", {
  methods: ["POST", "DELETE", "OPTIONS"],
  authLevel: "anonymous",
  route: "capture/{captureId}/auto-add",
  handler: withCors(withAuth(captureAutoAdd)),
});
