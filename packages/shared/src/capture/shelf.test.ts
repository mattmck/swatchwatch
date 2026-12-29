import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatShelfAge, shelfEntryKey, shelfStatus, withShelfEntry } from "./shelf";

describe("shelf", () => {
  it("knows a bottle by its barcode, else by its scan", () => {
    assert.equal(shelfEntryKey({ gtin: "1", captureId: "c" }), "gtin:1");
    assert.equal(shelfEntryKey({ gtin: null, captureId: "c" }), "capture:c");
    assert.equal(shelfEntryKey({ captureId: null }), null);
  });

  it("says where an entry stands after what was done with it", () => {
    const of = (acted?: "added" | "wishlisted" | "bought_another") => shelfStatus({ verdict: "new", acted });
    assert.deepEqual([of(), of("added"), of("bought_another"), of("wishlisted")], ["new", "owned", "owned", "wishlist"]);
  });

  it("updates one entry in its place, and nothing for a key it does not have", () => {
    const state = { entries: [{ key: "a", n: 1 }, { key: "b", n: 1 }], repeatKey: "a" };
    assert.deepEqual(withShelfEntry(state, "b", (entry) => ({ ...entry, n: 2 })), { entries: [{ key: "a", n: 1 }, { key: "b", n: 2 }], repeatKey: "a" });
    assert.equal(withShelfEntry(state, "c", (entry) => entry), state);
  });

  it("formats ages", () => {
    assert.equal(formatShelfAge(0, 10_000), "just now");
    assert.equal(formatShelfAge(0, 120_000), "2 min ago");
    assert.equal(formatShelfAge(0, 2 * 3_600_000), "2 h ago");
    assert.equal(formatShelfAge(10_000, 0), "just now");
  });
});
