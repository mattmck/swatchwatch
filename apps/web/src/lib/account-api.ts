/** `/api/account` profile calls (#701). Deletion is `deleteAccount` in `api.ts`. */
import type { AccountProfile, AccountProfileUpdateRequest } from "swatchwatch-shared";
import { accountRequest } from "./api";

export { getAccountProfile } from "./api";

export function saveDisplayName(displayName: string): Promise<AccountProfile> {
  const body: AccountProfileUpdateRequest = { displayName };
  return accountRequest({ method: "PATCH", body: JSON.stringify(body) });
}
