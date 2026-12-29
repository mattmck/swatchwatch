/** `/api/account` profile calls (#701). Deletion is `deleteAccount` in `api.ts`. */
import type { AccountCreateRequest, AccountProfile, AccountProfileUpdateRequest } from "swatchwatch-shared";
import { accountRequest } from "./api";

export { getAccountProfile } from "./api";

/** Starts the account of a sign-in that has none. Repeating it returns the same account. */
export function startAccount(account: AccountCreateRequest): Promise<AccountProfile> {
  return accountRequest({ method: "POST", body: JSON.stringify(account) });
}

/** Stores a name, choices about email, or both. */
export function saveAccount(update: AccountProfileUpdateRequest): Promise<AccountProfile> {
  return accountRequest({ method: "PATCH", body: JSON.stringify(update) });
}

export function saveDisplayName(displayName: string): Promise<AccountProfile> {
  return saveAccount({ displayName });
}
