import { ACCOUNT_DELETE_CONFIRMATION, gettingStartedStorageKey, type DeleteAccountErrorCode } from "swatchwatch-shared";
import { clearApiCache, clearCache } from "./api-cache";
import { SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";
import { skinToneStorageKey } from "./looks-skin-tone";
import { clearAllShelves } from "./rapid-add-shelf";
import { clearStickyHints } from "./sticky-hints-store";

/**
 * Self-serve account deletion (#539): the pure parts of the `/account` page.
 *
 * `DELETE /api/account` removes the server data. The browser also holds copies of the user's own
 * data (saved looks waiting to upload, the Rapid Add shelf, saved API responses, skin tone), and a
 * look still waiting to upload would be sent to the new, empty account the next time the app is used. So the
 * page clears them with `clearLocalAccountData` once the server has confirmed the delete.
 */

/** True when the typed text is the confirmation word. Case and outer spaces are forgiven: phone keyboards capitalise only the first letter. */
export function isDeleteConfirmationTyped(input: string): boolean {
  return input.trim().toUpperCase() === ACCOUNT_DELETE_CONFIRMATION;
}

/** Shown only when the API itself said the delete was rolled back (500 `delete_failed`). */
export const ACCOUNT_NOT_DELETED_MESSAGE = "We couldn't delete your account. Nothing was removed. Please try again.";

/**
 * Shown when the request failed without the API saying what happened: no answer (the connection
 * dropped, possibly after the delete went through) or an error page from something in between.
 */
export const ACCOUNT_DELETE_UNCONFIRMED_MESSAGE =
  "We couldn't confirm that your account was deleted. Please try again.";

/**
 * What to show when the delete request fails. A refusal (4xx) carries a message written for users
 * and is shown as it is. "Nothing was removed" is said only for the API's own `delete_failed`
 * answer; any other failure leaves the result unknown, and trying again is safe either way.
 */
export function accountDeleteErrorMessage(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const message = error instanceof Error ? error.message.trim() : "";
  if (typeof status === "number" && status >= 400 && status < 500 && message) return message;
  const code = (error as { body?: { code?: unknown } | null } | null)?.body?.code;
  const rolledBack: DeleteAccountErrorCode = "delete_failed";
  return code === rolledBack ? ACCOUNT_NOT_DELETED_MESSAGE : ACCOUNT_DELETE_UNCONFIRMED_MESSAGE;
}

type AccountDataStore = Pick<Storage, "length" | "key" | "removeItem">;

/** Keys that hold one user's data, exactly or as `<key>:<userId>`. Device settings (theme, install prompt, reference data) are not listed. */
const ACCOUNT_DATA_KEYS = [
  SAVED_LOOKS_PENDING_KEY,
  SAVED_LOOKS_CACHE_KEY,
  skinToneStorageKey(null),
  gettingStartedStorageKey(null),
];

export function isAccountDataKey(key: string): boolean {
  return ACCOUNT_DATA_KEYS.some((base) => key === base || key.startsWith(`${base}:`));
}

/**
 * Removes the deleted user's data from this browser: saved looks (pending and cached), skin tone,
 * the getting-started checklist, the Rapid Add shelf, the sticky brand hints and the saved API
 * responses. Never throws (storage can be blocked). Returns how many keys it removed itself.
 */
export function clearLocalAccountData(storage: (AccountDataStore & Storage) | null | undefined): number {
  let removed = 0;
  try {
    clearAllShelves(storage);
    clearStickyHints(storage);
    // Forgets the in-memory cache owner and wipes the browser's saved API responses.
    clearApiCache();
    if (!storage) return 0;
    clearCache(storage);
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key && isAccountDataKey(key)) keys.push(key);
    }
    for (const key of keys) {
      storage.removeItem(key);
      removed += 1;
    }
  } catch {
    // Blocked storage holds nothing we could have cleared.
  }
  return removed;
}
