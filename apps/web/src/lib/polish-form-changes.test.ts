import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { changedPolishFields } from "./polish-form-changes";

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
