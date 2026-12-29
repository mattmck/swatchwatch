import type {
  StoragePlaceAssignRequest,
  StoragePlaceAssignResponse,
  StoragePlaceCreateRequest,
  StoragePlaceDeleteResponse,
  StoragePlaceErrorResponse,
  StoragePlaceSavedResponse,
  StoragePlacesResponse,
} from "swatchwatch-shared";
import { noticeNoAccount } from "./account-gate";
import { API_BASE_URL, ApiError, getAuthHeaders } from "./api";

/** `/api/storage-places*` (#1117): the caller's own places. Pages use `storagePlaces` and `movePolishes`. */
async function call<T>(path: string, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", request?: unknown): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/storage-places${path}`, {
    method,
    headers: { ...(request === undefined ? {} : { "Content-Type": "application/json" }), ...(await getAuthHeaders()) },
    ...(request === undefined ? {} : { body: JSON.stringify(request) }),
  });
  const body = await response.json().catch(() => ({ error: "Unknown error" }));
  if (!response.ok) {
    const failure = new ApiError(response.status, body.error ?? "Request failed", body);
    noticeNoAccount(failure);
    throw failure;
  }
  return body as T;
}

export const listStoragePlaces = () => call<StoragePlacesResponse>("", "GET");
export const createStoragePlace = (request: StoragePlaceCreateRequest) => call<StoragePlaceSavedResponse>("", "POST", request);
export const renameStoragePlace = (id: string, name: string) =>
  call<StoragePlaceSavedResponse>(`/${encodeURIComponent(id)}`, "PATCH", { name });
export const deleteStoragePlace = (id: string) => call<StoragePlaceDeleteResponse>(`/${encodeURIComponent(id)}`, "DELETE");
export const orderStoragePlaces = (ids: string[]) => call<StoragePlacesResponse>("/order", "PUT", { ids });
export const assignStoragePlace = (request: StoragePlaceAssignRequest) =>
  call<StoragePlaceAssignResponse>("/assign", "PUT", request);

/** What the API said about a place that is gone, or a name that is taken; null for any other failure. */
export function storagePlaceProblem(error: unknown): StoragePlaceErrorResponse | null {
  if (!(error instanceof ApiError)) return null;
  const body = error.body as Partial<StoragePlaceErrorResponse> | null | undefined;
  return body?.code === "place_not_found" || body?.code === "place_name_taken" || body?.code === "too_many_places"
    ? (body as StoragePlaceErrorResponse)
    : null;
}
