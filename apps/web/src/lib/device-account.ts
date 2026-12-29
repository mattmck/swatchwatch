/**
 * Which account this browser's saved copies belong to (#682). Without this the next person to
 * sign in on a shared phone sees the last one's saved looks and Rapid Add shelf.
 *
 * The value is MSAL's opaque account id, never an email. Other open tabs watch the key to notice
 * a sign-out or an account change (`auth-provider.tsx`).
 */
import { gettingStartedStorageKey } from "swatchwatch-shared";
import { ADD_GUARD_SESSION_KEY, safeSessionStorage } from "./add-guard";
import { clearApiCache, clearCache } from "./api-cache";
import { notForMeKey } from "./gap-families";
import { lastUsedPlace } from "./last-used-place";
import { LIST_SELECTIONS_KEY } from "./list-selections";
import {
  mergeSavedLooks,
  parseSavedLooks,
  pendingLooksKey,
  SAVED_LOOKS_CACHE_KEY,
  SAVED_LOOKS_PENDING_KEY,
} from "./looks-saved";
import { skinToneStorageKey } from "./looks-skin-tone";
import { clearNameDraft } from "./name-draft";
import { quickLogAttempts } from "./quick-log-attempts";
import { clearAllShelves, takeManualSave } from "./rapid-add-shelf";
import { endInventoryRuns, inventoryModeStorageKey } from "./inventory-run";
import { runPlace } from "./run-place";
import { storagePlaces } from "./storage-places";
import { clearStickyHints } from "./sticky-hints-store";
import { USER_FEATURES_STORAGE_KEY } from "./user-features-store";

export const DEVICE_ACCOUNT_KEY = "swatchwatch:device-account";
const SIGNED_OUT = "signed-out";

export function readDeviceAccount(storage: Storage | null | undefined): string | null {
  try {
    return storage?.getItem(DEVICE_ACCOUNT_KEY) ?? null;
  } catch {
    return null;
  }
}

/**
 * Looks still waiting to upload from before they were stored per account move under the account
 * this browser last belonged to, so nobody else receives them.
 */
function keepPendingLooks(storage: Storage | null | undefined, accountId: string): void {
  try {
    const unowned = storage?.getItem(SAVED_LOOKS_PENDING_KEY);
    if (!storage || !unowned) return;
    const key = pendingLooksKey(accountId);
    const looks = mergeSavedLooks(parseSavedLooks(storage.getItem(key)), parseSavedLooks(unowned));
    storage.setItem(key, JSON.stringify(looks));
    storage.removeItem(SAVED_LOOKS_PENDING_KEY);
  } catch {
    // Blocked or full storage: the list stays where it was.
  }
}

/**
 * Removes the copies that are not safe to show to someone else: the saved-looks list, the Rapid
 * Add shelf, brand hints, saved API responses, the features they see (#969), what the manual form left
 * for Rapid Add to say, a half-typed name, the manis logged with one tap, the storage places and what is ticked in a list (#1117) and the dupe warnings
 * silenced in this tab. Unsent
 * looks stay, under their own account's key; so do skin tone, the getting-started list, the inventory
 * mode switch (its run is ended) and the colors the Gap Map does not suggest, where they are stored
 * under the user's id. Their shared key, used while that id is not known, is removed (#745).
 */
function forgetCopies(storage: Storage | null | undefined): void {
  clearApiCache();
  takeManualSave(safeSessionStorage());
  clearNameDraft(safeSessionStorage());
  quickLogAttempts.clear();
  storagePlaces.clear();
  runPlace.clear();
  lastUsedPlace.clear();
  try {
    safeSessionStorage()?.setItem(LIST_SELECTIONS_KEY, "null");
    safeSessionStorage()?.setItem(ADD_GUARD_SESSION_KEY, "[]");
  } catch {
    // Blocked storage holds nothing to clear.
  }
  if (!storage) return;
  try {
    clearCache(storage);
    clearAllShelves(storage);
    clearStickyHints(storage);
    storage.removeItem(SAVED_LOOKS_CACHE_KEY);
    storage.removeItem(USER_FEATURES_STORAGE_KEY);
    storage.removeItem(skinToneStorageKey(null));
    storage.removeItem(gettingStartedStorageKey(null));
    storage.removeItem(notForMeKey(null));
    storage.removeItem(inventoryModeStorageKey(null));
    endInventoryRuns(storage);
  } catch {
    // Blocked storage holds nothing to clear.
  }
}

/** The account recorded in this browser, or null when it is signed out or nothing is recorded. */
function lastAccount(marker: string | null): string | null {
  return marker === SIGNED_OUT ? null : marker;
}

/** Call with the signed-in account before the app renders. */
export function claimDeviceForAccount(storage: Storage | null | undefined, accountId: string): void {
  const marker = readDeviceAccount(storage);
  keepPendingLooks(storage, lastAccount(marker) ?? accountId);
  try {
    // Nothing recorded (a session from before this marker): only the server's copy is dropped.
    if (marker === null) storage?.removeItem(SAVED_LOOKS_CACHE_KEY);
    else if (marker !== accountId) forgetCopies(storage);
    storage?.setItem(DEVICE_ACCOUNT_KEY, accountId);
  } catch {
    // Without storage there is nothing to carry over either.
  }
}

/**
 * Sign-out. The marker is kept as `signed-out`, so the next claim clears again whatever a request
 * that was still in flight wrote back.
 */
export function forgetDeviceAccount(storage: Storage | null | undefined): void {
  const previous = lastAccount(readDeviceAccount(storage));
  if (previous) keepPendingLooks(storage, previous);
  forgetCopies(storage);
  try {
    storage?.setItem(DEVICE_ACCOUNT_KEY, SIGNED_OUT);
  } catch {
    // Nothing more can be done.
  }
}
