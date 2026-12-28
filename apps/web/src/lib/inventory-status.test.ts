import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  archiveReasonUpdate,
  bottlesText,
  canRebuy,
  formStatusForSave,
  isArchivingChange,
  isOwnedPolish,
  quantityChangeUpdate,
  rebuyUpdate,
  undoArchiveUpdate,
} from "./inventory-status";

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

describe("quantityChangeUpdate", () => {
  it("adding a catalog or wishlist polish makes it owned with one bottle", () => {
    assert.deepEqual(quantityChangeUpdate({}, 1), { quantity: 1, status: "owned" });
    assert.deepEqual(quantityChangeUpdate({ status: "wishlist", quantity: 0 }, 1), { quantity: 1, status: "owned" });
  });

  it("adding an archived or wishlist polish is one bottle, whatever count it kept (#1039); one in Destash keeps its own", () => {
    assert.deepEqual(quantityChangeUpdate({ status: "archived", quantity: 2 }, 1), { quantity: 1, status: "owned" });
    assert.deepEqual(quantityChangeUpdate({ status: "wishlist", quantity: 3 }, 1), { quantity: 1, status: "owned" });
    assert.deepEqual(quantityChangeUpdate({ status: "destash", quantity: 2 }, 1), { quantity: 2, status: "owned" });
  });

  it("increments and decrements owned polishes", () => {
    assert.deepEqual(quantityChangeUpdate({ status: "owned", quantity: 2 }, 1), { quantity: 3, status: "owned" });
    assert.deepEqual(quantityChangeUpdate({ status: "owned", quantity: 2 }, -1), { quantity: 1, status: "owned" });
  });

  it("decrementing the last bottle archives the polish, never wishlists it (D5c)", () => {
    assert.deepEqual(quantityChangeUpdate({ status: "owned", quantity: 1 }, -1), { quantity: 0, status: "archived" });
    assert.deepEqual(quantityChangeUpdate({ status: "owned", quantity: 0 }, -1), { quantity: 0, status: "archived" });
  });

  it("decrementing a polish that is not owned changes nothing", () => {
    assert.deepEqual(quantityChangeUpdate({ status: "destash", quantity: 1 }, -1), { quantity: 1, status: "destash" });
  });
});

describe("archive flow (D5c)", () => {
  it("detects an owned polish being archived", () => {
    assert.equal(isArchivingChange({ status: "owned" }, quantityChangeUpdate({ status: "owned", quantity: 1 }, -1)), true);
    assert.equal(isArchivingChange({ status: "owned" }, { status: "owned" }), false);
    assert.equal(isArchivingChange({ status: "wishlist" }, { status: "archived" }), false);
    assert.equal(isArchivingChange({ status: "archived" }, { status: "archived" }), false);
  });

  it("archives an owned polish saved from the edit form with 0 bottles", () => {
    assert.equal(formStatusForSave("owned", 0), "archived");
    assert.equal(formStatusForSave("owned", 2), "owned");
    assert.equal(formStatusForSave("wishlist", 0), "wishlist");
    assert.equal(formStatusForSave("destash", 0), "destash");
  });

  it("builds the reason, undo and rebuy request bodies", () => {
    assert.deepEqual(archiveReasonUpdate("decluttered"), { status: "archived", archiveReason: "decluttered" });
    // The API puts back what it recorded; these count when it recorded nothing.
    assert.deepEqual(undoArchiveUpdate({ quantity: 3 }), { status: "owned", quantity: 3, undoArchive: true });
    assert.deepEqual(undoArchiveUpdate({ quantity: 0 }), { status: "owned", quantity: 1, undoArchive: true });
    assert.deepEqual([bottlesText({ quantity: 3 }), bottlesText({ quantity: 1 })], ["3 bottles", undefined]);
    assert.deepEqual(rebuyUpdate(), { status: "wishlist" });
  });

  it("offers Rebuy only on archived polishes", () => {
    assert.equal(canRebuy({ status: "archived" }), true);
    for (const status of ["owned", "wishlist", "destash", null] as const) {
      assert.equal(canRebuy({ status }), false);
    }
  });
});
