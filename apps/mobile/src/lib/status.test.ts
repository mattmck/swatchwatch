import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COLLECTION_PRESETS, quickLogRole, statusActionsFor } from "./status";

describe("status helpers", () => {
  it("only an archived polish can be rebought onto the wishlist (D5)", () => {
    const owned = statusActionsFor("owned").map((a) => (a.kind === "status" ? a.status : a.kind));
    assert.ok(!owned.includes("wishlist"));
    const archived = statusActionsFor("archived").map((a) => (a.kind === "status" ? a.status : a.kind));
    assert.ok(archived.includes("wishlist"));
    assert.ok(statusActionsFor("wishlist").some((a) => a.kind === "remove"));
  });

  it("the untried preset filters owned rows only", () => {
    assert.deepEqual(COLLECTION_PRESETS.find((p) => p.key === "untried")?.filters, { status: ["owned"], untried: true });
  });

  it("toppers log as topper", () => {
    assert.equal(quickLogRole(["shimmer", "Topper"]), "topper");
    assert.equal(quickLogRole(["creme"]), "color");
  });
});
