import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addColorHref } from "../components/no-color-note";
import { hasNoColor } from "./no-color";

describe("hasNoColor (#1041)", () => {
  it("is a color polish nobody has a color for", () => {
    assert.equal(hasNoColor({}), true, "saved with the word Teal and no swatch");
    assert.equal(hasNoColor({ vendorHex: "#2A9D8F" }), false);
    assert.equal(hasNoColor({ nameHex: "#008080" }), false, "a guess is a color, shown as one");
    assert.equal(hasNoColor({ productCategory: "topper" }), false, "a topper has none of its own");
    assert.equal(hasNoColor({ productCategory: "base_coat" }), false);
  });

  it("the way to add one is the edit form at its swatches", () => {
    assert.equal(addColorHref("7"), "/polishes/new?id=7#swatch");
    assert.equal(addColorHref("7", "/polishes?scope=all"), "/polishes/new?id=7&returnTo=%2Fpolishes%3Fscope%3Dall#swatch");
  });
});
