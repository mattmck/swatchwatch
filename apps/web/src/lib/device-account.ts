/**
 * Which account this browser's saved copies belong to (#682). Saved looks are not stored per
 * account, so without this the next person to sign in on a shared phone sees them, and pending
 * ones are uploaded into their account.
 *
 * The value is MSAL's opaque account id, never an email. Other open tabs watch the key to notice
 * a sign-out or an account change (`auth-provider.tsx`).
 */
import { clearApiCache, clearCache } from "./api-cache";
import { SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";
import { clearAllShelves } from "./rapid-add-shelf";
import { clearStickyHints } from "./sticky-hints-store";

export const DEVICE_ACCOUNT_KEY = "swatchwatch:device-account";

export function readDeviceAccount(storage: Storage | null | undefined): string | null {
  try {
    return storage?.getItem(DEVICE_ACCOUNT_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Removes the copies that are not safe to show to someone else: saved looks, the Rapid Add shelf,
 * brand hints and saved API responses. Skin tone and the getting-started list are kept: they are
 * stored under the user's own id.
 */
function forgetCopies(storage: Storage | null | undefined): void {
  clearApiCache();
  if (!storage) return;
  try {
    clearCache(storage);
    clearAllShelves(storage);
    clearStickyHints(storage);
    storage.removeItem(SAVED_LOOKS_PENDING_KEY);
    storage.removeItem(SAVED_LOOKS_CACHE_KEY);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

/** Call with the signed-in account before the app renders. */
export function claimDeviceForAccount(storage: Storage | null | undefined, accountId: string): void {
  const previous = readDeviceAccount(storage);
  if (previous !== null && previous !== accountId) forgetCopies(storage);
  try {
    storage?.setItem(DEVICE_ACCOUNT_KEY, accountId);
  } catch {
    // Without storage there is nothing to carry over either.
  }
}

/** Sign-out. */
export function forgetDeviceAccount(storage: Storage | null | undefined): void {
  forgetCopies(storage);
  try {
    storage?.removeItem(DEVICE_ACCOUNT_KEY);
  } catch {
    // Nothing more can be done.
  }
}
