import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishStatus } from "../types/inventory";
import type { Polish, PolishSaved } from "../types/polish";
import { savedCase, savedOf } from "./saved-case";

const held = (extra: Partial<PolishSaved> = {}): PolishSaved => ({ as: "catalog", alreadyHeld: true, ...extra });
const on = (status: PolishStatus) => ({ status });

describe("savedCase", () => {
  it("a new row is the catalog's or the user's own, whatever else was asked", () => {
    assert.deepEqual(savedCase(on("owned"), { as: "private", alreadyHeld: false }), { kind: "private" });
    assert.deepEqual(savedCase(on("wishlist"), { as: "catalog", alreadyHeld: false }, { asked: "wishlist", addedBottle: true }), { kind: "catalog" });
  });

  it("a polish that was moved is said to be, before any bottle", () => {
    assert.deepEqual(savedCase(on("owned"), held({ movedFrom: "archived", anotherBottle: true }), { asked: "owned" }), { kind: "moved", from: "archived" });
    assert.deepEqual(savedCase(on("owned"), held({ movedFrom: "owned" })), { kind: "owned-before" }, "from where it is, is no move");
  });

  it("an owned polish stays when another list was asked", () => {
    assert.deepEqual(savedCase(on("owned"), held(), { asked: "wishlist" }), { kind: "stayed-owned", asked: "wishlist" });
    assert.deepEqual(savedCase({ status: null }, held(), { asked: "destash" }), { kind: "stayed-owned", asked: "destash" }, "an old API leaves the status out");
    assert.deepEqual(savedCase(on("destash"), held(), { asked: "destash" }), { kind: "listed-before", on: "destash" });
  });

  it("another bottle only when the API counted one, or the button for it was sent for the first time", () => {
    assert.deepEqual(savedCase(on("owned"), held({ anotherBottle: true }), { asked: "owned" }), { kind: "another-bottle" });
    assert.deepEqual(savedCase(on("owned"), held(), { asked: "owned", addedBottle: true }), { kind: "another-bottle" });
    assert.deepEqual(savedCase(on("owned"), held(), { asked: "owned" }), { kind: "owned-before" });
  });
});

it("savedOf reads the answer of an API that did not say what it did", () => {
  assert.deepEqual(savedOf({ ownSubmitted: true } as Polish), { as: "private", alreadyHeld: false });
  assert.deepEqual(savedOf({} as Polish), { as: "catalog", alreadyHeld: false });
  assert.deepEqual(savedOf({ saved: held() } as unknown as Polish), held());
});
