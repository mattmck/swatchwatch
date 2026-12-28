import type { CaptureUndoRequest, CaptureUndoResponse } from "swatchwatch-shared";
import { noticeNoAccount } from "./account-gate";
import { API_BASE_URL, ApiError, getAuthHeaders } from "./api";

/**
 * Take back what a scan saved. Safe to send again: a repeat gets the first one's answer. `takeOneBottle`:
 * of a polish that was changed since, still take the one bottle this scan counted.
 */
export async function undoCaptureSave(captureId: string, request: CaptureUndoRequest = {}): Promise<CaptureUndoResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/undo`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...await getAuthHeaders() },
    body: JSON.stringify(request),
  });
  const body = await response.json().catch(() => ({ error: "Unknown error" }));
  if (!response.ok) {
    const failure = new ApiError(response.status, body.error ?? "Request failed", body);
    noticeNoAccount(failure);
    throw failure;
  }
  return body as CaptureUndoResponse;
}
