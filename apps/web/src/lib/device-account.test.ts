import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  claimDeviceForAccount,
  DEVICE_ACCOUNT_KEY,
  forgetDeviceAccount,
  readDeviceAccount,
} from "./device-account";
import { SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";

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

const COPIES = {
  [SAVED_LOOKS_PENDING_KEY]: "[1]",
  [SAVED_LOOKS_CACHE_KEY]: "[2]",
  "swatchwatch:api-cache:v1:account-a:polish:1": "{}",
  "swatchwatch-theme": "dark",
};

describe("claimDeviceForAccount", () => {
  it("clears the previous account's copies when someone else signs in", () => {
    const storage = memoryStorage({ ...COPIES, [DEVICE_ACCOUNT_KEY]: "account-a" });
    claimDeviceForAccount(storage, "account-b");
    assert.equal(storage.getItem(SAVED_LOOKS_PENDING_KEY), null);
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), null);
    assert.equal(storage.getItem("swatchwatch:api-cache:v1:account-a:polish:1"), null);
    assert.equal(storage.getItem("swatchwatch-theme"), "dark", "device settings stay");
    assert.equal(readDeviceAccount(storage), "account-b");
  });

  it("keeps everything for the same account, and when no account was recorded", () => {
    const markers: Record<string, string>[] = [{ [DEVICE_ACCOUNT_KEY]: "account-a" }, {}];
    for (const marker of markers) {
      const storage = memoryStorage({ ...COPIES, ...marker });
      claimDeviceForAccount(storage, "account-a");
      assert.equal(storage.getItem(SAVED_LOOKS_PENDING_KEY), "[1]");
      assert.equal(readDeviceAccount(storage), "account-a");
    }
  });
});

describe("forgetDeviceAccount", () => {
  it("leaves nothing of the account after sign-out", () => {
    const storage = memoryStorage({ ...COPIES, [DEVICE_ACCOUNT_KEY]: "account-a" });
    forgetDeviceAccount(storage);
    assert.deepEqual(
      Array.from({ length: storage.length }, (_, i) => storage.key(i)),
      ["swatchwatch-theme"],
    );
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
