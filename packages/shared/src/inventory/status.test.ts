import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bottleCount, heldBottles, holdsBottles, isOwnedPolish, shelfQuantity, startsWithOneBottle, statusChangePatch } from "./status";

describe("isOwnedPolish", () => {
  it("is driven by status, not quantity", () => {
    assert.equal(isOwnedPolish({ status: "owned" }), true);
    assert.equal(isOwnedPolish({ status: "wishlist" }), false);
    assert.equal(isOwnedPolish({ status: "destash" }), false);
    assert.equal(isOwnedPolish({ status: "archived" }), false);
    assert.equal(isOwnedPolish({ status: null }), false);
    assert.equal(isOwnedPolish({}), false);
  });
});

describe("bottles", () => {
  it("only Owned and Destash hold any, whatever count the polish kept", () => {
    assert.deepEqual((["owned", "destash", "wishlist", "archived", null, undefined] as const).map(holdsBottles), [true, true, false, false, false, false]);
    assert.equal(heldBottles({ status: "destash", quantity: 2 }), 2);
    assert.equal(heldBottles({ status: "archived", quantity: 2 }), 0);
    assert.equal(heldBottles({ status: "owned" }), 0);
    assert.equal(heldBottles({ status: "owned", quantity: -1 }), 0);
  });

  it("are counted in words", () => assert.deepEqual([1, 2, 0].map(bottleCount), ["1 bottle", "2 bottles", "0 bottles"]));

  it("start at one for a polish that comes back, not for one that has them or was on no list", () => {
    for (const status of ["owned", "destash"] as const) {
      assert.equal(startsWithOneBottle("archived", status), true);
      assert.equal(startsWithOneBottle("wishlist", status), true);
      assert.equal(startsWithOneBottle(null, status), false);
    }
    assert.equal(startsWithOneBottle("destash", "owned"), false);
    assert.equal(startsWithOneBottle("archived", "wishlist"), false);
  });
});

describe("statusChangePatch", () => {
  it("owning or destashing keeps at least one bottle", () => {
    assert.deepEqual(statusChangePatch({ quantity: 0 }, "owned"), { status: "owned", quantity: 1 });
    assert.deepEqual(statusChangePatch({}, "owned"), { status: "owned", quantity: 1 });
    assert.deepEqual(statusChangePatch({ status: null, quantity: 0 }, "owned"), { status: "owned", quantity: 1 });
    assert.deepEqual(statusChangePatch({ status: "owned", quantity: 3 }, "destash"), { status: "destash", quantity: 3 });
    assert.deepEqual(statusChangePatch({ status: "destash", quantity: 3 }, "owned"), { status: "owned", quantity: 3 });
    // These hold no bottles, whatever count they kept (#1039).
    for (const status of ["archived", "wishlist"] as const) {
      assert.deepEqual(statusChangePatch({ status, quantity: 3 }, "owned"), { status: "owned", quantity: 1 });
      assert.deepEqual(statusChangePatch({ status, quantity: 3 }, "destash"), { status: "destash", quantity: 1 });
    }
  });

  it("wishlist and archive leave the bottle count alone", () => {
    assert.deepEqual(statusChangePatch({ quantity: 2 }, "wishlist"), { status: "wishlist" });
    assert.deepEqual(statusChangePatch({ quantity: 2 }, "archived"), { status: "archived" });
    assert.deepEqual(statusChangePatch({ status: "owned", quantity: 3 }, "wishlist"), { status: "wishlist" });
  });
});

describe("shelfQuantity (#675)", () => {
  it("counts from the polish as it is now, not from what the shelf remembers", () => {
    assert.equal(shelfQuantity({ status: "owned", quantity: 3 }, "bought_another"), 4);
    assert.equal(shelfQuantity({ status: "owned", quantity: 3 }, "add"), 3, "Add never lowers the count");
  });

  it("starts at one bottle when the user does not own it", () => {
    for (const current of [{}, { status: "wishlist", quantity: 0 }, { status: "archived", quantity: 2 }]) {
      assert.equal(shelfQuantity(current, "add"), 1);
      assert.equal(shelfQuantity(current, "bought_another"), 1);
    }
  });

  it("keeps the bottles of a polish in Destash, which are still in the drawer", () => {
    assert.equal(shelfQuantity({ status: "destash", quantity: 2 }, "add"), 2);
    assert.equal(shelfQuantity({ status: "destash", quantity: 2 }, "bought_another"), 3);
  });
});
