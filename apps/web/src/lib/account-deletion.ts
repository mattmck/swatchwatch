import { gettingStartedStorageKey } from "swatchwatch-shared";
import { ACCOUNT_READY_KEY, EMAIL_CHOICE_DUE_KEY } from "./account-gate";
import { clearApiCache, clearCache } from "./api-cache";
import { readDeviceAccount } from "./device-account";
import { GAP_NOT_FOR_ME_KEY } from "./gap-families";
import { pendingLooksKey, SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";
import { skinToneStorageKey } from "./looks-skin-tone";
import { inventoryModeStorageKey } from "./inventory-run";
import { quickLogAttempts } from "./quick-log-attempts";
import { runPlace } from "./run-place";
import { storagePlaces } from "./storage-places";
import { clearAllShelves } from "./rapid-add-shelf";
import { clearStickyHints } from "./sticky-hints-store";
import { USER_FEATURES_STORAGE_KEY } from "./user-features-store";

/**
 * Self-serve account deletion (#539): the pure parts of the `/account` page.
 *
 * `DELETE /api/account` removes the server data. The browser also holds copies of the user's own
 * data (saved looks waiting to upload, the Rapid Add shelf, saved API responses, skin tone), and a
 * look still waiting to upload would be sent to a new account started with the same sign-in. So the
 * page clears them with `clearLocalAccountData` once the server has confirmed the delete, and
 * `AccountGate` does when it finds that the account was deleted elsewhere.
 */

// The confirmation check and the failure messages are shared with the mobile app.
export {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ACCOUNT_NOT_DELETED_MESSAGE,
  accountDeleteErrorMessage,
  isDeleteConfirmationTyped,
} from "swatchwatch-shared";

type AccountDataStore = Pick<Storage, "length" | "key" | "removeItem">;

/** Keys that hold one user's data, exactly or as `<key>:<userId>`. Device settings (theme, install prompt, reference data) are not listed. */
const ACCOUNT_DATA_KEYS = [
  SAVED_LOOKS_PENDING_KEY,
  SAVED_LOOKS_CACHE_KEY,
  skinToneStorageKey(null),
  gettingStartedStorageKey(null),
  inventoryModeStorageKey(null),
  ACCOUNT_READY_KEY,
  USER_FEATURES_STORAGE_KEY,
  GAP_NOT_FOR_ME_KEY,
  EMAIL_CHOICE_DUE_KEY,
];

export function isAccountDataKey(key: string): boolean {
  return ACCOUNT_DATA_KEYS.some((base) => key === base || key.startsWith(`${base}:`));
}

/**
 * Removes the deleted user's data from this browser: saved looks (pending and cached), skin tone,
 * the colors the Gap Map does not suggest, the getting-started checklist, the Rapid Add shelf and
 * inventory mode switch, the sticky brand hints, the manis logged with one tap, the storage places and the saved API
 * responses. Never throws (storage can be blocked). Returns how many keys it removed itself.
 */
export function clearLocalAccountData(storage: (AccountDataStore & Storage) | null | undefined): number {
  let removed = 0;
  quickLogAttempts.clear();
  storagePlaces.clear();
  runPlace.clear();
  try {
    clearAllShelves(storage);
    clearStickyHints(storage);
    // Looks another account on this browser has not uploaded yet are not the deleted user's.
    const ownPending = pendingLooksKey(readDeviceAccount(storage));
    // Forgets the in-memory cache owner and wipes the browser's saved API responses.
    clearApiCache();
    if (!storage) return 0;
    clearCache(storage);
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      const someoneElses = key?.startsWith(`${SAVED_LOOKS_PENDING_KEY}:`) && key !== ownPending;
      if (key && isAccountDataKey(key) && !someoneElses) keys.push(key);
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
