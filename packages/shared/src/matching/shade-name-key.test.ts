import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeMatchText } from "./normalize";
import { SHADE_NAME_KEY_EXAMPLES, SHADE_NAME_KEY_PAIRS, shadeNameKey, shadeNameWords } from "./shade-name-key";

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

  it("answers every pair: one name or two (mixed scripts, symbols, numbers, spelled-out marks)", () => {
    for (const [a, b, same] of SHADE_NAME_KEY_PAIRS) {
      assert.equal(shadeNameKey(a) === shadeNameKey(b), same, `${JSON.stringify(a)} / ${JSON.stringify(b)}`);
    }
  });

  it("never reduces a name to less than its own letters, digits and symbols", () => {
    // What the first version did: `桜 01` → `01`, `Чёрный Holo` → `holo`, `C++` → `c`, `<3` → `3`.
    for (const name of ["\u685C 01", "\u0427\u0451\u0440\u043D\u044B\u0439 Holo", "C++", "<3", "I \u2665 You", "Unicorn \u{1F984}", "20/20"]) {
      const key = shadeNameKey(name);
      assert.ok(key.startsWith("="), JSON.stringify(name));
      assert.equal(key.length - 1, name.normalize("NFKD").replace(/ /g, "").length, JSON.stringify(name));
    }
  });

  it("gives a blank name the empty key, whatever the kind of space", () => {
    for (const name of ["", " \t\n", "\u00A0", "\u3000", "\u2003\u200B\uFEFF"]) {
      assert.equal(shadeNameKey(name), "", JSON.stringify(name));
    }
    assert.equal(shadeNameKey(undefined as unknown as string), "");
  });

  it("equals the bottle matcher's key for a plain name without number separators or spelled-out marks", () => {
    for (const [name, key] of SHADE_NAME_KEY_EXAMPLES) {
      if (key === "" || key.startsWith("=") || /[./,:-]/.test(key) || /\((?:c|r|tm)\)/i.test(name)) continue;
      assert.equal(normalizeMatchText(name), key, JSON.stringify(name));
    }
  });

  it("is not fooled by the marker character it uses for number separators", () => {
    assert.equal(shadeNameKey("Version 1\u0001.5"), "version1.5");
    assert.equal(shadeNameKey("\u0001"), "");
  });
});

describe("shadeNameWords", () => {
  it("is equal for spellings that differ in case, accents, apostrophes, punctuation and & / and", () => {
    for (const [a, b] of [
      ["Curtain  call", "Curtain Call"],
      ["You're A Doll", "You\u2019re a Doll"],
      ["Dont Be Koi", "Don't Be Koi"],
      ["Sip Back & Relax", "Sip Back And Relax"],
      ["Yes", "Yes!"],
      ["Big Apple Red!", "big apple red"],
      ["Day-Dream", "Day Dream"],
      ["Cr\u00E8me Br\u00FBl\u00E9e", "Creme Brulee"],
      ["Glass Candy\u2122", "Glass Candy"],
    ]) {
      assert.equal(shadeNameWords(a), shadeNameWords(b), `${a} / ${b}`);
    }
  });

  it("differs where the words break or a number changes, though the key is shared", () => {
    for (const [a, b] of [
      ["Day Dream", "Daydream"],
      ["E=mc^2", "E = mc\u00B2"],
      ["A.M.", "AM"],
    ]) {
      assert.equal(shadeNameKey(a), shadeNameKey(b), `${a} / ${b}`);
      assert.notEqual(shadeNameWords(a), shadeNameWords(b), `${a} / ${b}`);
    }
    assert.equal(shadeNameWords("Version 1.5"), "version 1.5");
    assert.equal(shadeNameWords("  Sip Back & Relax "), "sip back and relax");
  });
});
