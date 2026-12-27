import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isAccountDataKey } from "./account-deletion";
import { notForMeKey, readNotForMe, writeNotForMe } from "./gap-families";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

describe("Not for me on the Gap Map", () => {
  it("is kept per account, in the order of the map, and gone when nothing is left out", () => {
    const storage = memoryStorage();
    writeNotForMe(storage, "account-a", ["yellows-golds", "reds"]);
    assert.deepEqual(readNotForMe(storage, "account-a"), ["reds", "yellows-golds"]);
    assert.deepEqual(readNotForMe(storage, "account-b"), []);
    writeNotForMe(storage, "account-a", []);
    assert.equal(storage.getItem(notForMeKey("account-a")), null);
  });

  it("ignores what it cannot read", () => {
    for (const value of ["{", "7", '{"reds":true}', '["plaid"]']) {
      assert.deepEqual(readNotForMe(memoryStorage({ [notForMeKey(null)]: value }), null), [], value);
    }
    const blocked = () => {
      throw new Error("blocked");
    };
    assert.deepEqual(readNotForMe({ getItem: blocked }, null), []);
    assert.doesNotThrow(() => writeNotForMe({ setItem: blocked, removeItem: blocked }, null, ["reds"]));
    assert.deepEqual(readNotForMe(null, null), []);
  });

  it("goes with the account when it is deleted", () => {
    assert.equal(isAccountDataKey(notForMeKey("account-a")), true);
  });
});
