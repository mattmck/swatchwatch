import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { claimString, nameClaim } from "./jwt";

describe("nameClaim", () => {
  it("returns the name claim", () => {
    assert.equal(nameClaim({ name: " Ada Lovelace " }), "Ada Lovelace");
  });

  it("treats Entra's placeholder name as no name", () => {
    assert.equal(nameClaim({ name: "unknown" }), undefined);
    assert.equal(nameClaim({ name: "Unknown", given_name: "Ada" }), "Ada");
  });

  it("falls back to given_name, and to nothing", () => {
    assert.equal(nameClaim({ given_name: "Ada" }), "Ada");
    assert.equal(nameClaim({}), undefined);
    assert.equal(nameClaim(null), undefined);
  });
});

describe("claimString", () => {
  it("takes the first non-empty claim, including the first entry of a list", () => {
    assert.equal(claimString({ email: " ", emails: ["a@example.com"] }, "email", "emails"), "a@example.com");
  });
});
