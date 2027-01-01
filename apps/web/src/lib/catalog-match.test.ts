import assert from "node:assert/strict";
import { it } from "node:test";
import { catalogMatchChanges, describeDifferences } from "./catalog-match";

const mine = { brand: "OPI", name: "big apple red", finishes: ["Matte"], collection: "", displayHex: "#AA0000" };

it("names what changes, and only that", () => {
  assert.deepEqual(catalogMatchChanges(mine, { brand: "OPI", name: "Big Apple Red", finishes: ["Creme", "Shimmer"], collection: "NYC", displayHex: "#C2185B" }), [
    "The name changes from big apple red to Big Apple Red.",
    "The finish changes from Matte to Creme, Shimmer.",
    "The collection becomes NYC.",
  ]);
  // Different hexes with one name for both: nothing else would say so to a screen reader.
  assert.deepEqual(catalogMatchChanges({ ...mine, displayHex: "#F7A8C1" }, { ...mine, collection: null, displayHex: "#F46A8D" }), [
    "The color becomes a slightly different light pink.",
  ]);
  assert.deepEqual(catalogMatchChanges(mine, { ...mine, finishes: [], collection: null }), ["The finish Matte goes: the catalog has none."]);
  assert.deepEqual(catalogMatchChanges(mine, { ...mine, collection: null }), []);
  // A list of the shop is not a collection the polish would get (#1132).
  assert.deepEqual(catalogMatchChanges(mine, { ...mine, collection: "all-products" }), []);
  assert.deepEqual(catalogMatchChanges(mine, { ...mine, displayHex: null }), ["Your color goes: the catalog has none for it yet."]);
  assert.deepEqual(catalogMatchChanges({ ...mine, displayHex: null }, { ...mine, displayHex: null }), []);
});

it("tells an admin what speaks against an exact match", () => {
  assert.equal(describeDifferences([]), null);
  assert.equal(describeDifferences(["finish", "vendor_code"]), "Look first: the finishes differ, the vendor codes differ.");
});
