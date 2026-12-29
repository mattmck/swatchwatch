import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_VIBE, gettingStartedStorageKey } from "swatchwatch-shared";
import { readSuppressedGuardKeys, suppressGuardKey } from "./add-guard";
import {
  claimDeviceForAccount,
  DEVICE_ACCOUNT_KEY,
  forgetDeviceAccount,
  readDeviceAccount,
} from "./device-account";
import { clearLocalAccountData, isAccountDataKey } from "./account-deletion";
import { USER_FEATURES_STORAGE_KEY } from "./user-features-store";
import { parseSavedLooks, pendingLooksKey, SAVED_LOOKS_CACHE_KEY, SAVED_LOOKS_PENDING_KEY } from "./looks-saved";
import { skinToneStorageKey } from "./looks-skin-tone";
import { inventoryModeStorageKey } from "./inventory-run";
import { quickLogAttempts } from "./quick-log-attempts";
import { leaveManualSave, takeManualSave } from "./rapid-add-shelf";
import { lastUsedPlace } from "./last-used-place";
import { createListSelections, LIST_SELECTIONS_KEY } from "./list-selections";
import { runPlace } from "./run-place";
import { storagePlaces } from "./storage-places";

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
  [USER_FEATURES_STORAGE_KEY]: "{}",
  "swatchwatch:api-cache:v1:account-a:polish:1": "{}",
  "swatchwatch-theme": "dark",
};

const keys = (storage: Storage) => Array.from({ length: storage.length }, (_, i) => storage.key(i)).sort();

describe("claimDeviceForAccount", () => {
  it("forgets the storage places and where Rapid Add was putting its bottles (#1117)", () => {
    const places = { places: [{ id: "31", name: "Mum's bathroom", count: 1 }], withoutPlace: 0 };
    storagePlaces.put(places);
    runPlace.set({ id: "31", name: "Mum's bathroom" });
    lastUsedPlace.set("31");
    let told = 0;
    const stop = runPlace.subscribe(() => (told += 1));
    claimDeviceForAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }), "account-b");
    assert.equal(storagePlaces.get().places, null);
    assert.equal(lastUsedPlace.get(), null);
    assert.equal(told, 1);
    storagePlaces.put(places);
    clearLocalAccountData(memoryStorage());
    assert.equal(storagePlaces.get().places, null);
    stop();
  });

  it("clears the previous account's copies when someone else signs in", () => {
    const storage = memoryStorage({ ...COPIES, [DEVICE_ACCOUNT_KEY]: "account-a" });
    claimDeviceForAccount(storage, "account-b");
    assert.equal(storage.getItem(SAVED_LOOKS_CACHE_KEY), null);
    assert.equal(storage.getItem(USER_FEATURES_STORAGE_KEY), null);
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

  it("removes what was stored before the user id was known, and keeps what is stored under one (#745)", () => {
    const storage = memoryStorage({
      [skinToneStorageKey(null)]: '{"undertone":"warm","depth":"tan"}',
      [skinToneStorageKey("7")]: '{"undertone":"cool","depth":"fair"}',
      [gettingStartedStorageKey(null)]: "{}",
      [inventoryModeStorageKey(null)]: "{}",
      [inventoryModeStorageKey("7")]: "{}",
      [DEVICE_ACCOUNT_KEY]: "account-a",
    });
    forgetDeviceAccount(storage);
    assert.deepEqual(keys(storage), [DEVICE_ACCOUNT_KEY, skinToneStorageKey("7"), inventoryModeStorageKey("7")].sort());
  });

  it("forgets what the manual form saved for Rapid Add to say, on sign-out and on a change of account (#935)", (t) => {
    const session = memoryStorage();
    Object.assign(globalThis, { window: { sessionStorage: session } });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));
    const save = { shadeId: "7", display: "OPI — Big Apple Red" };

    leaveManualSave(session, save);
    forgetDeviceAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }));
    assert.equal(takeManualSave(session), null);

    leaveManualSave(session, save);
    claimDeviceForAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }), "account-b");
    assert.equal(takeManualSave(session), null);

    leaveManualSave(session, save);
    claimDeviceForAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }), "account-a");
    assert.deepEqual(takeManualSave(session), save, "the same person still sees it");
  });

  it("forgets the dupe warnings silenced in this tab, on sign-out and on a change of account (#745)", (t) => {
    const session = memoryStorage();
    Object.assign(globalThis, { window: { sessionStorage: session } });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));

    suppressGuardKey(session, "shade:1");
    assert.equal(readSuppressedGuardKeys(session).size, 1);
    forgetDeviceAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }));
    assert.equal(readSuppressedGuardKeys(session).size, 0);

    suppressGuardKey(session, "shade:1");
    claimDeviceForAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }), "account-a");
    assert.equal(readSuppressedGuardKeys(session).size, 1, "the same person keeps them");
    claimDeviceForAccount(memoryStorage({ [DEVICE_ACCOUNT_KEY]: "account-a" }), "account-b");
    assert.equal(readSuppressedGuardKeys(session).size, 0);
  });

  it("forgets what is ticked in a list, on sign-out and on a change of account (#1117)", (t) => {
    const session = memoryStorage();
    Object.assign(globalThis, { window: { sessionStorage: session } });
    t.after(() => Reflect.deleteProperty(globalThis, "window"));
    const deviceOf = (account: string) => memoryStorage({ [DEVICE_ACCOUNT_KEY]: account });
    const selections = createListSelections(() => session, () => "account-a");

    for (const leave of [() => forgetDeviceAccount(deviceOf("account-a")), () => claimDeviceForAccount(deviceOf("account-a"), "account-b")]) {
      selections.write("owned|", ["1", "2"]);
      claimDeviceForAccount(deviceOf("account-a"), "account-a");
      assert.deepEqual(selections.read("owned|"), ["1", "2"], "the same person keeps it");
      leave();
      assert.deepEqual(selections.read("owned|"), []);
      assert.ok(!session.getItem(LIST_SELECTIONS_KEY)?.includes("1"));
    }
  });

  it("forgets the manis logged with one tap, on sign-out, a change of account and account deletion", (t) => {
    const session = memoryStorage();
    Object.assign(globalThis, { window: { sessionStorage: session } });
    t.after(() => {
      quickLogAttempts.clear();
      Reflect.deleteProperty(globalThis, "window");
    });
    const tap = () => quickLogAttempts.find({ wornOn: "2026-12-27", polishes: [{ shadeId: "1" }] }).requestId;
    const deviceOf = (account: string) => memoryStorage({ [DEVICE_ACCOUNT_KEY]: account });

    for (const leave of [
      () => forgetDeviceAccount(deviceOf("account-a")),
      () => claimDeviceForAccount(deviceOf("account-a"), "account-b"),
      () => clearLocalAccountData(deviceOf("account-a")),
    ]) {
      const mine = tap();
      claimDeviceForAccount(deviceOf("account-a"), "account-a");
      assert.equal(tap(), mine, "the same person keeps them");
      leave();
      assert.equal(session.getItem("swatchwatch:quick-log-attempts"), null);
      assert.notEqual(tap(), mine, "nor are they kept in memory");
    }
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
