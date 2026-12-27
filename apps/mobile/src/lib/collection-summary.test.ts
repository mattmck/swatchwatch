import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { summarizeCollection } from "./collection-summary";

const row = (extra: Partial<Polish> = {}) => ({ status: "owned", triedAt: null, productCategory: "color", ...extra }) as Polish;
const coats = (["base_coat", "top_coat", "treatment", "accessory"] as const).map((productCategory) => row({ productCategory }));

describe("summarizeCollection", () => {
  it("counts every owned row, and untried among color polishes and toppers only", () => {
    const summary = summarizeCollection([row(), row(), row({ productCategory: "topper" }), ...coats], 2);
    assert.deepEqual(summary, { owned: 7, untried: 3, untriedPercent: 100, wishlist: 2 });
  });

  it("goes by the shared rule, also for a row without a category or with an older `isUntried`", () => {
    const rows = [row({ productCategory: undefined }), row({ triedAt: "2026-01-01" }), row({ productCategory: "top_coat", isUntried: true })];
    assert.deepEqual(summarizeCollection(rows, 0), { owned: 3, untried: 1, untriedPercent: 50, wishlist: 0 });
  });

  it("has no percentage without a polish that can be untried, and ignores rows that are not owned", () => {
    assert.equal(summarizeCollection(coats, 0).untriedPercent, null);
    assert.deepEqual(summarizeCollection([row({ status: "wishlist" })], Number.NaN), { owned: 0, untried: 0, untriedPercent: null, wishlist: 0 });
  });
});
