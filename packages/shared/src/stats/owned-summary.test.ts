import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { summarizeOwned, type OwnedSummaryRow } from "./owned-summary";

const row = (fields: Partial<OwnedSummaryRow>): OwnedSummaryRow => ({
  brand: "Mooncat", rating: null, finish: null, finishes: null, family: null, category: "color", hex: "#112233", estimated: false, ...fields,
});

describe("summarizeOwned", () => {
  it("does not count a shop's list as a finish (#1132)", () => {
    const shop = row({ finish: "all-products", finishes: [] });
    const summary = summarizeOwned([shop, shop, row({ finish: "all-products", finishes: ["thermal"] }), row({ finish: "chrome" })]);
    assert.deepEqual(summary.finishes, [{ finish: "thermal", count: 1 }, { finish: "chrome", count: 1 }]);
    assert.deepEqual(summary.colors.map((color) => color.finishes), [[], [], ["thermal"], ["chrome"]]);
    assert.equal(summary.count, 4);
  });
});
