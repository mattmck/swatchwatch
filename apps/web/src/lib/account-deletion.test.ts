import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { gettingStartedStorageKey, stickyHintsStorageKey } from "swatchwatch-shared";
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ACCOUNT_NOT_DELETED_MESSAGE,
  accountDeleteErrorMessage,
  clearLocalAccountData,
  isAccountDataKey,
  isDeleteConfirmationTyped,
} from "./account-deletion";
import { ApiError } from "./api";
import { EMAIL_CHOICE_DUE_KEY } from "./account-gate";
import { API_CACHE_PREFIX } from "./api-cache";
import { SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";
import { skinToneStorageKey } from "./looks-skin-tone";
import { inventoryModeStorageKey } from "./inventory-run";
import { shelfStorageKey } from "./rapid-add-shelf";
import { USER_FEATURES_STORAGE_KEY } from "./user-features-store";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial));
  return {
    get length() {
      return data.size;
    },
    key: (index: number) => [...data.keys()][index] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  };
}

function keysOf(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index) as string).sort();
}

describe("isDeleteConfirmationTyped", () => {
  it("accepts the word in any case, with outer spaces", () => {
    for (const typed of ["DELETE", "delete", "Delete", "  DELETE  "]) {
      assert.equal(isDeleteConfirmationTyped(typed), true, typed);
    }
  });

  it("rejects anything else", () => {
    for (const typed of ["", " ", "DELET", "DELETE!", "DEL ETE", "yes", "DELETE account"]) {
      assert.equal(isDeleteConfirmationTyped(typed), false, typed);
    }
  });
});

describe("accountDeleteErrorMessage", () => {
  it("shows the API's own message for a refusal", () => {
    const refused = new ApiError(403, "Admin accounts cannot be deleted here. Remove the admin role in Entra first.");
    assert.equal(accountDeleteErrorMessage(refused), refused.message);
  });

  it("says nothing was removed only when the API reports its own rollback", () => {
    const rolledBack = new ApiError(500, "Failed to delete account", {
      error: "Failed to delete account",
      requestId: "abc",
      code: "delete_failed",
    });
    assert.equal(accountDeleteErrorMessage(rolledBack), ACCOUNT_NOT_DELETED_MESSAGE);
    assert.match(ACCOUNT_NOT_DELETED_MESSAGE, /Nothing was removed/);
  });

  it("does not claim a result it cannot know", () => {
    assert.doesNotMatch(ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, /nothing was removed/i);
    // The connection dropped: the delete may have gone through.
    assert.equal(accountDeleteErrorMessage(new TypeError("Failed to fetch")), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    // A 5xx that is not the API's JSON (`handleResponse` falls back to "Unknown error").
    assert.equal(
      accountDeleteErrorMessage(new ApiError(502, "Unknown error", { error: "Unknown error" })),
      ACCOUNT_DELETE_UNCONFIRMED_MESSAGE
    );
    assert.equal(accountDeleteErrorMessage(new ApiError(500, "Failed to delete account")), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(accountDeleteErrorMessage(new ApiError(409, "  ")), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(accountDeleteErrorMessage(null), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
  });
});

describe("clearLocalAccountData", () => {
  const deviceSettings = {
    "swatchwatch-theme": "dark",
    "swatchwatch.reference-data.v1": "{}",
    "swatchwatch-install-prompt-dismissed-at": "1",
    "swatchwatch:rapid-add:auto-capture": "off",
    "someone-elses-key": "x",
  };

  it("removes every per-user key and keeps device settings", () => {
    const storage = memoryStorage({
      [SAVED_LOOKS_PENDING_KEY]: "[]",
      [SAVED_LOOKS_CACHE_KEY]: "[]",
      [skinToneStorageKey(null)]: "{}",
      [skinToneStorageKey("7")]: "{}",
      [gettingStartedStorageKey(null)]: "{}",
      [gettingStartedStorageKey("7")]: "{}",
      [shelfStorageKey("7")]: "[]",
      [stickyHintsStorageKey("7")]: "{}",
      [inventoryModeStorageKey("7")]: "{}",
      [`${API_CACHE_PREFIX}user`]: "7",
      [USER_FEATURES_STORAGE_KEY]: "{}",
      [`${EMAIL_CHOICE_DUE_KEY}:7`]: "1",
      ...deviceSettings,
    });

    clearLocalAccountData(storage);

    assert.deepEqual(keysOf(storage), Object.keys(deviceSettings).sort());
  });

  it("matches a key exactly or as key:userId, never a longer look-alike", () => {
    assert.equal(isAccountDataKey(SAVED_LOOKS_PENDING_KEY), true);
    assert.equal(isAccountDataKey(`${skinToneStorageKey(null)}:12`), true);
    assert.equal(isAccountDataKey(`${SAVED_LOOKS_PENDING_KEY}-backup`), false);
    assert.equal(isAccountDataKey("swatchwatch-theme"), false);
  });

  it("does not throw when storage is missing or blocked", () => {
    assert.equal(clearLocalAccountData(null), 0);
    const blocked = new Proxy({} as Storage, {
      get() {
        throw new Error("blocked");
      },
    });
    assert.doesNotThrow(() => clearLocalAccountData(blocked));
  });
});
