import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_VIBE } from "swatchwatch-shared";
import {
  claimDeviceForAccount,
  DEVICE_ACCOUNT_KEY,
  forgetDeviceAccount,
  readDeviceAccount,
} from "./device-account";
import { clearLocalAccountData, isAccountDataKey } from "./account-deletion";
import { parseSavedLooks, pendingLooksKey, SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    clear: () => values.clear(),
  };
}

const look = (name: string) =>
  JSON.stringify([
    {
      id: "tonal:-",
      templateId: "tonal",
      name,
      savedAt: "2026-12-01T00:00:00.000Z",
      vibe: DEFAULT_VIBE,
      steps: [{ role: "base", label: "Base", hex: "#aa0000", source: "template" }],
    },
  ]);

const pendingNames = (storage: Storage, account: string) =>
  parseSavedLooks(storage.getItem(pendingLooksKey(account))).map((saved) => saved.name);

const COPIES = {
  [SAVED_LOOKS_CACHE_KEY]: "[2]",
  "swatchwatch:api-cache:v1:account-a:polish:1": "{}",
  "swatchwatch-theme": "dark",
};

const keys = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).sort();

describe("claimDeviceForAccount", () => {
  it("clears the previous account's copies when someone else signs in", () => {
    const storage = memoryStorage({ ...COPIES, [DEVICE_ACCOUNT_KEY]: "account-a" });
    claimDeviceForAccount(storage, "account-b");
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), null);
    assert.equal(storage.getItem("swatchwatch:api-cache:v1:account-a:polish:1"), null);
    assert.equal(storage.getItem("swatchwatch-theme"), "dark", "device settings stay");
    assert.equal(readDeviceAccount(storage), "account-b");
  });

  it("keeps everything for the same account", () => {
    const storage = memoryStorage({ ...COPIES, [DEVICE_ACCOUNT_KEY]: "account-a" });
    claimDeviceForAccount(storage, "account-a");
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), "[2]");
    assert.equal(storage.getItem("swatchwatch:api-cache:v1:account-a:polish:1"), "{}");
  });

  it("drops only the server's copy when no account was recorded yet", () => {
    const storage = memoryStorage(COPIES);
    claimDeviceForAccount(storage, "account-a");
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), null);
    assert.equal(storage.getItem("swatchwatch:api-cache:v1:account-a:polish:1"), "{}");
  });

  it("moves unsent looks from before per-account storage under their owner", () => {
    const fresh = memoryStorage({ [SAVED_LOOKS_PENDING_KEY]: look("Old") });
    claimDeviceForAccount(fresh, "account-a");
    assert.deepEqual(pendingNames(fresh, "account-a"), ["Old"]);
    assert.equal(fresh.getItem(SAVED_LOOKS_PENDING_KEY), null);

    const shared = memoryStorage({ [SAVED_LOOKS_PENDING_KEY]: look("Old"), [DEVICE_ACCOUNT_KEY]: "account-a" });
    claimDeviceForAccount(shared, "account-b");
    assert.deepEqual(pendingNames(shared, "account-a"), ["Old"]);
    assert.deepEqual(pendingNames(shared, "account-b"), []);
  });

  it("clears again what a request wrote back after sign-out", () => {
    const storage = memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" });
    forgetDeviceAccount(storage);
    storage.setItem(SAVED_LOOKS_CACHE_KEY, "[late]");
    claimDeviceForAccount(storage, "account-b");
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), null);
  });
});

describe("forgetDeviceAccount", () => {
  it("removes the copies and keeps unsent looks under their own account", () => {
    const storage = memoryStorage({
      ...COPIES,
      [pendingLooksKey("account-a")]: look("Unsent"),
      [DEVICE_ACCOUNT_KEY]: "account-a",
    });
    forgetDeviceAccount(storage);
    assert.deepEqual(keys(storage), [DEVICE_ACCOUNT_KEY, "swatchwatch-theme", pendingLooksKey("account-a")].sort());

    claimDeviceForAccount(storage, "account-b");
    assert.deepEqual(pendingNames(storage, "account-b"), []);
    assert.deepEqual(pendingNames(storage, "account-a"), ["Unsent"]);
  });

  it("lets account deletion remove the deleted user's unsent looks, and no one else's", () => {
    assert.equal(isAccountDataKey(pendingLooksKey("account-a")), true);
    const storage = memoryStorage({
      [pendingLooksKey("account-a")]: look("Mine"),
      [pendingLooksKey("account-b")]: look("Theirs"),
      [DEVICE_ACCOUNT_KEY]: "account-a",
    });
    clearLocalAccountData(storage);
    assert.deepEqual(pendingNames(storage, "account-a"), []);
    assert.deepEqual(pendingNames(storage, "account-b"), ["Theirs"]);
  });

  it("never throws when storage is blocked", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    const storage = { ...memoryStorage(), getItem: blocked, setItem: blocked, removeItem: blocked };
    assert.doesNotThrow(() => forgetDeviceAccount(storage));
    assert.doesNotThrow(() => claimDeviceForAccount(storage, "account-a"));
    assert.equal(readDeviceAccount(storage), null);
    assert.doesNotThrow(() => forgetDeviceAccount(null));
  });
});
