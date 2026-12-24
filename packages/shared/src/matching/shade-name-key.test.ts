import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeMatchText } from "./normalize";
import { SHADE_NAME_KEY_EXAMPLES, shadeNameKey } from "./shade-name-key";

describe("shadeNameKey", () => {
  it("gives every example its expected key", () => {
    for (const [name, key] of SHADE_NAME_KEY_EXAMPLES) {
      assert.equal(shadeNameKey(name), key, JSON.stringify(name));
    }
  });

  it("joins the spellings issue #552 found split (apostrophes, a trailing !, & and 'and')", () => {
    assert.equal(shadeNameKey("You're A Doll"), shadeNameKey("You\u2019re A Doll"));
    assert.equal(shadeNameKey("After Midnight!"), shadeNameKey("After Midnight"));
    // KBShimmer: the catalog spelling and the label's.
    assert.equal(shadeNameKey("Sip Back & Relax"), shadeNameKey("Sip Back And Relax"));
    // Starrily: the catalog spelling and the label's.
    assert.equal(shadeNameKey("E=mc^2"), shadeNameKey("E = mc\u00B2"));
    assert.equal(shadeNameKey("CURTAIN  CALL"), shadeNameKey("Curtain Call"));
  });

  it("keeps different names apart", () => {
    assert.notEqual(shadeNameKey("Curtain Call"), shadeNameKey("Curtain Calls"));
    assert.notEqual(shadeNameKey("Lucky #7"), shadeNameKey("Lucky #8"));
    assert.notEqual(shadeNameKey("\u2665"), shadeNameKey("\u2661"));
    assert.notEqual(shadeNameKey("!!!"), shadeNameKey("???"));
  });

  it("equals the bottle matcher's key for every name with a letter or digit", () => {
    for (const [name, key] of SHADE_NAME_KEY_EXAMPLES) {
      if (key === "" || key.startsWith("=")) {
        assert.equal(normalizeMatchText(name), "", JSON.stringify(name));
      } else {
        assert.equal(normalizeMatchText(name), key, JSON.stringify(name));
      }
    }
  });

  it("never returns a key for a blank name and tolerates a missing one", () => {
    assert.equal(shadeNameKey(""), "");
    assert.equal(shadeNameKey(" \t\n"), "");
    assert.equal(shadeNameKey(undefined as unknown as string), "");
  });
});
