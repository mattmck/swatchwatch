import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COLOR_SOURCE_WORDS, displayColorSource, knownColors } from "./color-source";

const PICKED = "#2A9D8F";
const PHOTO = "#1E8C80";
const NAME = "#008080";

describe("color source", () => {
  it("never calls a color the user picked the brand's", () => {
    assert.equal(displayColorSource({ vendorHex: PICKED, ownSubmitted: true }), "you");
    assert.equal(displayColorSource({ vendorHex: PICKED }), "brand");
    assert.equal(COLOR_SOURCE_WORDS.you.text, "picked by you");
    // In the catalog since: for everybody, its maker included.
    assert.equal(displayColorSource({ vendorHex: PICKED, vendorHexPicked: true }), "user");
    assert.equal(displayColorSource({ vendorHex: PICKED, vendorHexPicked: true, ownSubmitted: true }), "you");
    assert.equal(COLOR_SOURCE_WORDS.user.text, "picked by a user");
  });

  it("never calls a color an admin picked the brand's (#1132)", () => {
    const labeled = { vendorHex: PICKED, vendorHexChecked: true, detectedHex: PHOTO };
    assert.equal(displayColorSource(labeled), "checked");
    assert.deepEqual(knownColors(labeled)[0], { hex: PICKED, source: "checked" });
    assert.equal(COLOR_SOURCE_WORDS.checked.text, "checked by SwatchWatch");
    assert.equal(COLOR_SOURCE_WORDS.checked.label, "Checked color");
    // It is about the vendor hex only, and a private polish of the caller's stays theirs.
    assert.equal(displayColorSource({ detectedHex: PHOTO, vendorHexChecked: true }), "photo");
    assert.equal(displayColorSource({ ...labeled, ownSubmitted: true }), "you");
    assert.equal(displayColorSource({ vendorHex: PICKED, vendorHexChecked: false }), "brand");
  });

  it("says when a color was measured, guessed or is not known", () => {
    assert.equal(displayColorSource({ detectedHex: PHOTO, nameHex: NAME, ownSubmitted: true }), "photo");
    assert.equal(displayColorSource({ nameHex: NAME }), "name");
    assert.equal(displayColorSource({}), null);
  });

  it("lists what is known, and the guess only when there is nothing better", () => {
    assert.deepEqual(knownColors({ vendorHex: PICKED, detectedHex: PHOTO, nameHex: NAME, ownSubmitted: true }), [
      { hex: PICKED, source: "you" },
      { hex: PHOTO, source: "photo" },
    ]);
    assert.deepEqual(knownColors({ nameHex: NAME }), [{ hex: NAME, source: "name" }]);
    assert.deepEqual(knownColors({}), []);
  });
});
