import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DISPLAY_NAME_MAX_LENGTH, normalizeDisplayName } from "./account";

describe("normalizeDisplayName", () => {
  it("keeps real names, tidied", () => {
    for (const [input, expected] of [
      ["Ada Lovelace", "Ada Lovelace"],
      ["  Ada \t  Lovelace ", "Ada Lovelace"],
      ["Jo", "Jo"],
      ["O'Brien-Smith", "O'Brien-Smith"],
      ["𠮷田", "𠮷田"],
      ["می‌را", "می‌را"],
      ["Sam 💅", "Sam 💅"],
    ]) {
      assert.equal(normalizeDisplayName(input), expected);
    }
  });

  it("refuses a huge value without normalizing it", () => {
    const started = Date.now();
    assert.equal(normalizeDisplayName("a" + "\u0301".repeat(100_000) + "\u0316".repeat(100_000)), null);
    assert.ok(Date.now() - started < 500);
  });

  it("refuses what is not a name", () => {
    const long = "a".repeat(DISPLAY_NAME_MAX_LENGTH + 1);
    for (const input of ["", "   ", "unknown", " Unknown ", "sam@example.com", "...", "💅", "a\u0000b", "a\u202Eb", long, 7, null, undefined]) {
      assert.equal(normalizeDisplayName(input), null, JSON.stringify(input));
    }
  });
});
