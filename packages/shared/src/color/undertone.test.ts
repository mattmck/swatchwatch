import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { undertone } from "./undertone";

describe("undertone", () => {
  it("calls reds and yellows warm, blues and greens cool, greys neutral", () => {
    assert.equal(undertone("#C41E1E"), "warm");
    assert.equal(undertone("#F5C518"), "warm");
    assert.equal(undertone("#1E4FC4"), "cool");
    assert.equal(undertone("#0FA3A3"), "cool");
    assert.equal(undertone("#888888"), "neutral");
    assert.equal(undertone("#FFFFFF"), "neutral");
  });
});
