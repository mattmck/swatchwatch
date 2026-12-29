import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishStatus } from "../types/inventory";
import { statusChangeText, statusNotUndoneText, statusUndoneText, undoOfStatusChange } from "./status-undo";

const polish = (status: PolishStatus | null, quantity = 3) => ({ brand: "OPI", name: "Big Apple Red", status, quantity });

describe("statusChangeText", () => {
  it("says where the polish went, and the bottles it has there", () => {
    const say = (from: PolishStatus | null, to: PolishStatus, quantity?: number) => {
      const { title, description } = statusChangeText(polish(from), polish(to, quantity));
      return `${title} | ${description}`;
    };
    assert.equal(say("owned", "wishlist"), "Moved to your wishlist | OPI Big Apple Red");
    assert.equal(say("owned", "destash"), "Moved to Destash | OPI Big Apple Red, 3 bottles");
    assert.equal(say("wishlist", "owned", 1), "Moved to your collection | OPI Big Apple Red, 1 bottle");
    assert.equal(say("wishlist", "archived"), "Archived | OPI Big Apple Red");
    assert.equal(say(null, "wishlist", 0), "Added to your wishlist | OPI Big Apple Red");
    assert.equal(say(null, "owned", 1), "Added to your collection | OPI Big Apple Red, 1 bottle");
  });

  it("says where a polish is back whose ♡ was switched off, or that it is on no list", () => {
    const off = (to: PolishStatus | null) => statusChangeText(polish("wishlist"), polish(to), { offWishlist: true });
    assert.deepEqual(off("owned"), {
      title: "Back in your collection, 3 bottles",
      description: "OPI Big Apple Red is off your wishlist, with everything on it.",
    });
    assert.deepEqual(off(null), { title: "Removed from your wishlist", description: "OPI Big Apple Red" });
  });
});

describe("undoOfStatusChange", () => {
  const undo = (from: PolishStatus | null, to: PolishStatus | null, offWishlist = false) =>
    undoOfStatusChange(polish(from, 3), polish(to, 1), { offWishlist });

  it("leaves to the API what only the API remembers", () => {
    for (const from of ["owned", "destash", "archived"] as const) assert.deepEqual(undo(from, "wishlist"), { kind: "off-wishlist" });
    for (const status of ["owned", "destash"] as const) {
      assert.deepEqual(undo(status, "archived"), { kind: "update", patch: { status, quantity: 3, undoArchive: true } });
    }
  });

  it("sends the status and the count from before between the collection and Destash", () => {
    assert.deepEqual(undo("owned", "destash"), { kind: "update", patch: { status: "owned", quantity: 3 } });
    assert.deepEqual(undo("destash", "owned"), { kind: "update", patch: { status: "destash", quantity: 3 } });
  });

  it("back on the wishlist or in the archive is no new move, so the API keeps what it remembers", () => {
    for (const status of ["wishlist", "archived"] as const) {
      for (const to of ["owned", "destash"] as const) {
        assert.deepEqual(undo(status, to), { kind: "update", patch: { status, quantity: 3, undoAdd: true } });
      }
    }
    assert.deepEqual(undo("wishlist", "archived"), { kind: "update", patch: { status: "wishlist", quantity: 3, undoAdd: true } });
  });

  it("the ♡ on again after it was switched off is a move: the API forgot where the polish was", () => {
    for (const to of ["owned", "destash", "archived", null] as const) {
      assert.deepEqual(undo("wishlist", to, true), { kind: "update", patch: { status: "wishlist", quantity: 3 } });
    }
  });

  it("takes a polish that was on no list off it, and has nothing to send when nothing moved", () => {
    assert.deepEqual(undo(null, "wishlist"), { kind: "remove" });
    assert.deepEqual(undo(null, "owned"), { kind: "remove" });
    assert.equal(undo("owned", "owned"), null);
    assert.equal(undoOfStatusChange({}, polish(null)), null);
  });
});

describe("after the Undo", () => {
  it("says where the polish is, or that it was left alone", () => {
    assert.deepEqual(statusUndoneText(polish("destash")), { title: "Back in Destash, 3 bottles", description: "OPI Big Apple Red" });
    assert.equal(statusUndoneText(polish("wishlist")).title, "Back on your wishlist");
    assert.equal(statusUndoneText(polish("archived")).title, "Back in your archive");
    assert.equal(statusUndoneText(polish(null)).title, "No longer on your list");
    assert.equal(statusNotUndoneText(polish("wishlist")).title, "OPI Big Apple Red was not moved back");
  });
});
