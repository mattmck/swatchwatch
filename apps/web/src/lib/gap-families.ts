import { HUE_FAMILY_ORDER, type HueFamily } from "swatchwatch-shared";

/**
 * Color families the user does not want suggested on the Gap Map ("Not for me", #1016). Kept in this
 * browser under the signed-in account, so nobody else on it sees them; deleting the account removes them.
 */
export const GAP_NOT_FOR_ME_KEY = "swatchwatch-gaps-not-for-me";

/** `accountId` as in `lib/device-account.ts`; the shared key is for when none is recorded. */
export function notForMeKey(accountId: string | null): string {
  return accountId ? `${GAP_NOT_FOR_ME_KEY}:${accountId}` : GAP_NOT_FOR_ME_KEY;
}

/** In the order of the map; anything unreadable or unknown is left out. */
export function readNotForMe(storage: Pick<Storage, "getItem"> | null, accountId: string | null): HueFamily[] {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(notForMeKey(accountId)) ?? "[]");
    return Array.isArray(stored) ? HUE_FAMILY_ORDER.filter((family) => stored.includes(family)) : [];
  } catch {
    return [];
  }
}

export function writeNotForMe(
  storage: Pick<Storage, "setItem" | "removeItem"> | null,
  accountId: string | null,
  families: readonly HueFamily[]
): void {
  try {
    if (families.length > 0) storage?.setItem(notForMeKey(accountId), JSON.stringify(families));
    else storage?.removeItem(notForMeKey(accountId));
  } catch {
    // Blocked or full storage: the choice lasts until the page is left.
  }
}
