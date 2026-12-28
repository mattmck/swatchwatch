/** `/api/account` profile calls (#701). Deletion is `deleteAccount` in `api.ts`. */
import type { AccountCreateRequest, AccountProfile, AccountProfileUpdateRequest } from "swatchwatch-shared";
import { accountRequest } from "./api";

export { getAccountProfile } from "./api";

/** Starts the account of a sign-in that has none. Repeating it returns the same account. */
export function startAccount(displayName: string): Promise<AccountProfile> {
  const body: AccountCreateRequest = { displayName };
  return accountRequest({ method: "POST", body: JSON.stringify(body) });
}

export function saveDisplayName(displayName: string): Promise<AccountProfile> {
  const body: AccountProfileUpdateRequest = { displayName };
  return accountRequest({ method: "PATCH", body: JSON.stringify(body) });
}
