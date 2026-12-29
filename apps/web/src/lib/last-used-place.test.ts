import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createLastUsedPlace, LAST_USED_PLACE_KEY } from "./last-used-place";

const session = (values = new Map<string, string>()) => ({
  values,
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
});

describe("the place used last (#1134)", () => {
  it("is kept through a reload, by its id only, until it is cleared", () => {
    const storage = session();
    createLastUsedPlace(() => storage).set("31");
    assert.deepEqual([...storage.values], [[LAST_USED_PLACE_KEY, "31"]]);
    const again = createLastUsedPlace(() => storage);
    assert.equal(again.get(), "31");
    again.clear();
    assert.equal(again.get(), null);
    assert.equal(createLastUsedPlace(() => storage).get(), null);
  });

  it("works for the page without storage", () => {
    const blocked = createLastUsedPlace(() => ({
      getItem: () => assert.fail("blocked"),
      setItem: () => assert.fail("blocked"),
    }));
    assert.equal(blocked.get(), null);
    blocked.set("31");
    assert.equal(blocked.get(), "31");
  });
});
