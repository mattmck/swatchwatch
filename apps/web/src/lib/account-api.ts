/** `/api/account` profile calls (#701). Deletion is `deleteAccount` in `api.ts`. */
import type { AccountProfile, AccountProfileUpdateRequest } from "swatchwatch-shared";
import { API_BASE_URL, ApiError, getAuthHeaders } from "./api";

/**
 * The first call after a sign-in often starts the server: that takes 12 s at the 95th percentile on
 * dev, 20.5 s at worst in 30 days. Giving up sooner tells a first-timer to check their connection (#746).
 */
const TIMEOUT_MS = 30_000;

async function accountRequest(init: { method?: "PATCH"; body?: string }): Promise<AccountProfile> {
  const headers: Record<string, string> = await getAuthHeaders();
  // No token could be renewed (the sign-in host is unreachable): sending the request anyway would
  // come back as a refused account.
  if (!headers.Authorization) throw new Error("No access token");
  if (init.body) headers["Content-Type"] = "application/json";
  const response = await fetch(`${API_BASE_URL}/account`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, body?.error ?? "Request failed", body ?? undefined);
  if (typeof body?.userId !== "number") throw new ApiError(502, "Unexpected answer from the server");
  return body as AccountProfile;
}

export function getAccountProfile(): Promise<AccountProfile> {
  return accountRequest({});
}

export function saveDisplayName(displayName: string): Promise<AccountProfile> {
  const body: AccountProfileUpdateRequest = { displayName };
  return accountRequest({ method: "PATCH", body: JSON.stringify(body) });
}
