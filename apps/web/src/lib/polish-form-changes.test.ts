import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { changedPolishFields, startsWithOneBottle, withStatus } from "./polish-form-changes";

const loaded = {
  brand: "Orly", name: "Rage", notes: "", rating: 3, quantity: "2", status: "owned" as PolishStatus,
  finishes: ["creme"], purchasePrice: "9", purchaseCurrency: "USD",
};
const payload: PolishUpdateRequest = {
  brand: "Orly", name: "Rage", notes: null, rating: 3, quantity: 2, status: "owned",
  finishes: ["creme"], finish: "creme", purchasePrice: 9, purchaseCurrency: "USD",
};

describe("changedPolishFields", () => {
  it("sends only what the user changed", () => {
    assert.deepEqual(changedPolishFields(loaded, { ...loaded }, payload), {});
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, notes: "x" }, { ...payload, notes: "x" }), { notes: "x" });
    assert.deepEqual(changedPolishFields({ ...loaded, notes: "old" }, loaded, payload), { notes: null });
  });

  it("sends a new bottle count without the status, which may have changed elsewhere", () => {
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, quantity: "3" }, { ...payload, quantity: 3 }), { quantity: 3 });
  });

  it("sends the status with the count when the save changes it", () => {
    assert.deepEqual(
      changedPolishFields(loaded, { ...loaded, quantity: "0" }, { ...payload, quantity: 0, status: "archived" }),
      { quantity: 0, status: "archived" }
    );
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, status: "destash" }, { ...payload, status: "destash" }), {
      quantity: 2,
      status: "destash",
    });
  });

  it("says that the count it sends with another status was on screen", () => {
    const typed = { ...payload, quantityTyped: true };
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, quantity: "4" }, { ...typed, quantity: 4 }), { quantity: 4 });
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, notes: "x" }, { ...typed, notes: "x" }), { notes: "x" });
    const archived = { ...loaded, status: "archived" as PolishStatus, quantity: "3" };
    const owned = { ...archived, status: "owned" as PolishStatus };
    assert.deepEqual(changedPolishFields(archived, owned, { ...typed, quantity: 3 }), { status: "owned", quantity: 3, quantityTyped: true });
  });

  it("sends fields that belong together, together", () => {
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, purchaseCurrency: "EUR" }, { ...payload, purchaseCurrency: "EUR" }), {
      purchasePrice: 9,
      purchaseCurrency: "EUR",
    });
    assert.deepEqual(changedPolishFields(loaded, { ...loaded, name: "Rage 2" }, { ...payload, name: "Rage 2" }), {
      brand: "Orly",
      name: "Rage 2",
    });
  });
});

describe("withStatus", () => {
  const archived = { status: "archived" as PolishStatus, quantity: "3" };

  it("starts a polish that comes back at one bottle, and shows the count it kept when it goes back", () => {
    for (const status of ["owned", "destash"] as const) {
      const back = withStatus(archived, archived, status);
      assert.deepEqual(back, { status, quantity: "1" });
      assert.equal(startsWithOneBottle("archived", status), true);
      assert.deepEqual(withStatus(archived, back, "archived"), archived);
    }
    assert.equal(withStatus({ status: "wishlist", quantity: "0" }, { status: "wishlist", quantity: "0" }, "owned").quantity, "1");
  });

  it("keeps a number that was typed", () => {
    assert.equal(withStatus(archived, { status: "archived", quantity: "2" }, "owned").quantity, "2");
    assert.equal(withStatus(archived, { status: "owned", quantity: "2" }, "wishlist").quantity, "2");
    // Between the two, the number stays.
    assert.equal(withStatus(archived, { status: "owned", quantity: "3" }, "destash").quantity, "3");
  });

  it("leaves the count of a polish the user has, and of a new one", () => {
    const owned = { status: "owned" as PolishStatus, quantity: "3" };
    assert.equal(withStatus(owned, owned, "destash").quantity, "3");
    assert.equal(withStatus(owned, { ...owned, status: "archived" }, "owned").quantity, "3");
    assert.equal(withStatus(null, owned, "wishlist").quantity, "3");
    assert.equal(startsWithOneBottle(null, "owned"), false);
  });
});
