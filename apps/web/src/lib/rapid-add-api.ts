import type { CaptureUndoResponse } from "swatchwatch-shared";
import { noticeNoAccount } from "./account-gate";
import { API_BASE_URL, ApiError, getAuthHeaders } from "./api";

/** Take back what a scan saved. Safe to send again: a repeat gets the first one's answer. */
export async function undoCaptureSave(captureId: string): Promise<CaptureUndoResponse> {
  const response = await fetch(`${API_BASE_URL}/capture/${captureId}/undo`, {
    method: "POST",
    headers: await getAuthHeaders(),
  });
  const body = await response.json().catch(() => ({ error: "Unknown error" }));
  if (!response.ok) {
    const failure = new ApiError(response.status, body.error ?? "Request failed", body);
    noticeNoAccount(failure);
    throw failure;
  }
  return body as CaptureUndoResponse;
}
