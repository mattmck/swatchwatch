import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PRODUCT_CATEGORIES } from "../constants/product-categories";
import { isUntriedInventory } from "./inventory";

describe("isUntriedInventory", () => {
  it("is true for an owned polish that was never tried", () => {
    assert.equal(isUntriedInventory({ status: "owned" }), true);
    assert.equal(isUntriedInventory({ status: "owned", triedAt: null, productCategory: null }), true);
    assert.equal(isUntriedInventory({ status: "owned", triedAt: "2026-01-01T00:00:00.000Z" }), false);
    for (const status of ["wishlist", "destash", "archived", null] as const) {
      assert.equal(isUntriedInventory({ status }), false);
    }
  });

  it("only color polishes and toppers can be untried (#1003)", () => {
    const untried = PRODUCT_CATEGORIES.filter((productCategory) => isUntriedInventory({ status: "owned", productCategory }));
    assert.deepEqual(untried, ["color", "topper"]);
  });
});
