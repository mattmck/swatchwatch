import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureCheckCandidate, CaptureCheckResponse, CreateCardEdits, CreateCardModel } from "swatchwatch-shared";
import { EMPTY_STICKY_HINTS } from "swatchwatch-shared";
import type { CheckedVerdict, NearDupeVerdict, OwnedVerdict } from "./capture-verdict";
import {
  addedText,
  bottleEvidence,
  echoMatchesBatch,
  photoLabel,
  pickRowView,
  savedNotice,
  surfaceChipStatus,
  undoneNotice,
  verdictAfterBottleAdd,
  verdictAfterCreate,
  verdictForPolish,
  verdictFromPickedCandidate,
  viewForSurface,
} from "./bottle-rapid-add";
import { shelfEntryFromVerdict } from "./rapid-add-shelf";

function candidate(overrides: Partial<CaptureCheckCandidate> = {}): CaptureCheckCandidate {
  return {
    entityType: "shade",
    entityId: "7",
    shadeId: "7",
    display: "Loud Lacquer — Pixie Dust",
    confidence: 0.874,
    ownership: { relationship: "notOwned" },
    ...overrides,
  };
}

function check(overrides: Partial<CaptureCheckResponse> = {}): CaptureCheckResponse {
  return {
    captureId: "c1",
    status: "processing",
    outcome: "needs_question",
    confidence: 0.4,
    candidates: [],
    ...overrides,
  };
}

describe("bottleEvidence", () => {
  it("collects the suggested brand, shade and the scanned gtin without empty keys", () => {
    const evidence = bottleEvidence(
      check({
        suggestedShade: {
          brandId: null,
          brandName: "Loud Lacquer",
          brandSource: "read",
          shadeName: null,
          hex: null,
          finish: null,
          gtin: null,
        },
      }),
      "4006381333931",
    );
    assert.deepEqual(evidence, { gtin: "4006381333931", brand: "Loud Lacquer" });
    assert.deepEqual(bottleEvidence(check()), {});
  });
});

describe("viewForSurface", () => {
  const base = {
    surface: "bottom" as const,
    frameType: "label" as const,
    prompt: "Now the bottom",
    hint: null,
    reason: null,
    optional: false,
    step: 2,
    total: 3,
  };

  it("keeps the server view for the same surface", () => {
    assert.equal(viewForSurface("bottom", base), base);
  });

  it("builds a default view for another surface and keeps the step counter", () => {
    const view = viewForSurface("glass", base);
    assert.equal(view.surface, "glass");
    assert.equal(view.frameType, "color");
    assert.equal(view.prompt, "Turn it so we see the color");
    assert.equal(view.step, 2);
    assert.equal(viewForSurface("box", null).optional, true);
  });
});

describe("surfaceChipStatus", () => {
  it("reports captured, skipped and open", () => {
    assert.equal(surfaceChipStatus("front", ["front"], []), "captured");
    assert.equal(surfaceChipStatus("bottom", ["front"], ["bottom"]), "skipped");
    assert.equal(surfaceChipStatus("glass", ["front"], ["bottom"]), "open");
  });
});

describe("pickRowView", () => {
  it("says the color agrees, and the ownership", () => {
    const row = pickRowView(
      candidate({ hex: "#112233", colorDistance: 0.0412, ownership: { relationship: "owned", quantity: 2 } }),
      null,
    );
    assert.equal(row.colorLabel, "Same color as your photo");
    assert.equal(pickRowView(candidate({ colorDistance: 0.08 }), null).colorLabel, "Similar color to your photo");
    // A right shade can be this far off: nothing is said against it.
    assert.equal(pickRowView(candidate({ colorDistance: 0.11 }), null).colorLabel, null);
    assert.equal(row.ownershipLabel, "Owned × 2");
    assert.equal(row.hex, "#112233");
    assert.equal(row.brandName, null);
  });

  it("omits the color delta when the glass photo gave none and labels a wishlist row", () => {
    const row = pickRowView(candidate({ ownership: { relationship: "wishlisted" } }), null);
    assert.equal(row.colorLabel, null);
    assert.equal(row.ownershipLabel, "On wishlist");
    assert.equal(pickRowView(candidate(), null).ownershipLabel, null);
  });

  it("names the brand only while the brands disagree", () => {
    const conflict = {
      hinted: { brandId: "1", name: "OPI", source: "hint" as const },
      read: { brandId: "2", name: "Loud Lacquer", source: "read" as const },
    };
    assert.equal(pickRowView(candidate({ brandId: "2" }), conflict).brandName, "Loud Lacquer");
    assert.equal(pickRowView(candidate({ brandId: "1" }), conflict).brandName, "OPI");
    assert.equal(pickRowView(candidate({ brandId: "3" }), conflict).brandName, null);
    assert.equal(pickRowView(candidate({ brandId: "2" }), null).brandName, null);
  });
});

describe("verdictFromPickedCandidate", () => {
  it("turns the picked candidate into a checked verdict", () => {
    const verdict = verdictFromPickedCandidate(check(), candidate({ hex: "#112233" }));
    assert.equal(verdict?.kind, "checked");
    if (verdict?.kind === "checked") {
      assert.equal(verdict.shadeId, "7");
      assert.equal(verdict.relationship, "notOwned");
      assert.equal(verdict.hex, "#112233");
    }
  });
});

describe("bottle add verdicts", () => {
  const owned: CheckedVerdict = {
    kind: "checked",
    relationship: "owned",
    display: "Loud Lacquer — Pixie Dust",
    shadeId: "7",
    quantity: 2,
    gtin: "",
  };
  const fresh: CheckedVerdict = { ...owned, relationship: "notOwned", quantity: undefined };

  it("says what an add did, from what there was and what there is", () => {
    assert.equal(addedText({ status: "owned" }, { quantity: 3 }), "Already in your collection, you have 3 bottles");
    assert.equal(addedText({ status: "owned" }, { quantity: 1 }), "Already in your collection");
    for (const status of ["wishlist", "archived", null] as const) {
      assert.equal(addedText({ status }, { quantity: 1 }), "Added to your collection");
    }
    // From Destash, or a retry that does not know what there was.
    assert.equal(addedText({ status: "destash" }, { quantity: 2 }), "Added to your collection, you have 2 bottles");
    assert.equal(addedText(null, { quantity: 3 }), "Added to your collection, you have 3 bottles");
  });

  it("changes with its polish when the shelf changed that", () => {
    const now = (status: "owned" | "wishlist" | "archived", quantity: number, id = "7") => ({ id, status, quantity });
    assert.deepEqual(verdictForPolish(owned, now("owned", 3)), { ...owned, quantity: 3 });
    assert.deepEqual(verdictForPolish(fresh, now("owned", 1)), { ...owned, quantity: 1 });
    assert.equal((verdictForPolish({ ...fresh, wishlistedNow: true }, now("wishlist", 0)) as CheckedVerdict).relationship, "wishlisted");
    const dupe = { kind: "near_dupe", display: "A — B", shadeId: "7", gtin: "" } as unknown as NearDupeVerdict;
    assert.deepEqual(verdictForPolish(dupe, now("owned", 1)), {
      kind: "checked", relationship: "owned", quantity: 1, display: "A — B", shadeId: "7", gtin: "",
    });
    // The extra bottle can still be taken back, from the count there is now; once it has been, that is the count.
    const counted = verdictAfterBottleAdd(owned, { inventoryItemId: "55", quantity: 3 }) as OwnedVerdict;
    assert.deepEqual(verdictForPolish(counted, now("owned", 4)), { ...counted, previousQuantity: 3, quantity: 4 });
    assert.equal((verdictForPolish(counted, now("owned", 4), { restored: true }) as OwnedVerdict).previousQuantity, 4);
    // Nothing to say again: another polish, or what the card shows already.
    for (const [verdict, polish] of [
      [owned, now("owned", 9, "8")],
      [owned, now("owned", 2)],
      [fresh, now("archived", 2)],
      [dupe, now("archived", 0)],
    ] as const) {
      assert.equal(verdictForPolish(verdict, polish), null);
    }
  });

  it("answers an owned add with the counted-another verdict that can be undone", () => {
    const verdict = verdictAfterBottleAdd(owned, { inventoryItemId: "55", quantity: 3 });
    assert.equal(verdict.kind, "owned");
    if (verdict.kind === "owned") {
      assert.equal(verdict.previousQuantity, 2);
      assert.equal(verdict.quantity, 3);
      assert.equal(verdict.inventoryItemId, "55");
    }
    // Five by now, though the card said two.
    const more = verdictAfterBottleAdd(owned, { inventoryItemId: "55", quantity: 6 }) as OwnedVerdict;
    assert.deepEqual([more.previousQuantity, more.quantity], [5, 6]);
  });

  it("answers a new add as added, and a wishlist purchase as matched", () => {
    const added = verdictAfterBottleAdd(fresh, { inventoryItemId: "55", quantity: 1 });
    assert.deepEqual(added, {
      kind: "added",
      display: "Loud Lacquer — Pixie Dust",
      inventoryItemId: "55",
      quantity: 1,
      shadeId: "7",
      priorOwnership: "none",
    });
    assert.equal(
      (verdictAfterBottleAdd({ ...owned, relationship: "wishlisted" }, {}) as { priorOwnership: string })
        .priorOwnership,
      "unknown",
    );
  });

  it("treats a near-dupe add as a new shade", () => {
    const dupe = { kind: "near_dupe", display: "A — B", shadeId: "9", gtin: "" } as unknown as NearDupeVerdict;
    assert.equal(verdictAfterBottleAdd(dupe, {}).kind, "added");
  });
});

describe("verdictAfterCreate", () => {
  const card: CreateCardModel = {
    captureId: "c1",
    brand: "Loud Lacquer",
    brandSource: "read",
    brandNeedsConfirm: true,
    shadeName: "Pixie Dust",
    hex: "#aabbcc",
    finish: "shimmer",
    gtin: "4006381333931",
  };
  const edits: CreateCardEdits = {
    brand: " Loud Lacquer ",
    shadeName: "Pixie Dust ",
    hex: "#aabbcc",
    finish: "shimmer",
    brandConfirmed: true,
  };

  it("shows the added verdict for an owned create", () => {
    assert.deepEqual(verdictAfterCreate({ id: "12", inventoryItemId: "40", finishes: ["creme"] }, card, edits, "owned"), {
      kind: "added",
      display: "Loud Lacquer — Pixie Dust",
      shadeId: "12",
      hex: "#aabbcc",
      // What was saved: an existing shade keeps its finish, whatever the card said.
      finishes: ["creme"],
      inventoryItemId: "40",
      priorOwnership: "none",
    });
  });

  it("says that a bottle was counted when the user had the polish (#1017)", () => {
    const counted = verdictAfterCreate({ id: "12", inventoryItemId: "40", quantity: 4 }, card, edits, "owned");
    assert.equal(savedNotice(counted)?.text, "Another bottle added, you now have 4", "the saved line, whose Undo takes it back");
    const first = verdictAfterCreate({ id: "12", inventoryItemId: "40", quantity: 1 }, card, edits, "owned");
    assert.equal(savedNotice(first)?.text, "Added to your collection", "from the wishlist, or a repeat of the save that made it");
    // Wishlist was tapped and the server left the owned polish alone: nothing was added.
    const left = verdictAfterCreate({ id: "12", inventoryItemId: "40", quantity: 3 }, card, edits, "owned", "wishlist");
    assert.equal(left.kind === "added" && left.priorOwnership, "unknown");
  });

  it("shows a wishlisted card for a wishlist create", () => {
    const verdict = verdictAfterCreate({ id: "12" }, card, edits, "wishlist");
    assert.equal(verdict.kind, "checked");
    if (verdict.kind === "checked") {
      assert.equal(verdict.relationship, "wishlisted");
      assert.equal(verdict.wishlistedNow, true);
      assert.equal(verdict.gtin, "4006381333931");
      assert.equal(verdict.hex, "#aabbcc");
    }
  });
});

describe("echoMatchesBatch", () => {
  const hints = { ...EMPTY_STICKY_HINTS, brand: "loud", brandCanonical: "Loud Lacquer", brandId: "9" };

  it("accepts an echo of the typed or the canonical brand, ignoring case", () => {
    assert.equal(echoMatchesBatch(hints, { raw: "Loud", brandId: "9", name: "Loud Lacquer" }), true);
    assert.equal(echoMatchesBatch(hints, { raw: "loud lacquer", brandId: "9", name: "Loud Lacquer" }), true);
  });

  it("rejects an echo for a brand the batch no longer has", () => {
    assert.equal(echoMatchesBatch(hints, { raw: "OPI", brandId: "1", name: "OPI" }), false);
    assert.equal(echoMatchesBatch(EMPTY_STICKY_HINTS, { raw: "OPI", brandId: "1", name: "OPI" }), false);
  });
});

describe("photoLabel", () => {
  it("names the side a photo shows, else what it was taken for", () => {
    assert.equal(photoLabel({ frameType: "label", quality: { surface: "front" } }), "Front");
    assert.equal(photoLabel({ frameType: "label", quality: { surface: "bottom" } }), "Bottom");
    assert.equal(photoLabel({ frameType: "color", quality: { surface: "glass" } }), "Glass");
    assert.equal(photoLabel({ frameType: "barcode", quality: {} }), "Barcode");
  });
});

describe("the finish of a polish", () => {
  const match = candidate({ hex: "#1F3FA8", finishes: ["holographic"] });
  it("goes from the check to the card, the saved line, the shelf and the undo line", () => {
    const verdict = verdictFromPickedCandidate({ captureId: "c1" } as CaptureCheckResponse, match) as CheckedVerdict;
    assert.deepEqual(verdict.finishes, ["holographic"]);
    assert.deepEqual(pickRowView(match, null).finishes, ["holographic"]);
    const added = verdictAfterBottleAdd(verdict, { inventoryItemId: "70", quantity: 1 });
    const saved = savedNotice(added)!;
    const entry = shelfEntryFromVerdict(added, { captureId: "c1", now: 1 });
    for (const look of [saved, entry, undoneNotice(saved, null)]) {
      assert.deepEqual([look?.hex, look?.finishes], ["#1F3FA8", ["holographic"]]);
    }
  });
});

describe("a new shade the user turns out to own already", () => {
  const card = { captureId: "c1", gtin: null } as unknown as CreateCardModel;
  const edits = { brand: "OPI", shadeName: "Red", hex: null, finish: null, brandConfirmed: true };
  it("shows the count that was saved, on the line and on the shelf", () => {
    const verdict = verdictAfterCreate({ id: "1", quantity: 3 }, card, edits, "owned");
    assert.equal(savedNotice(verdict)?.text, "Another bottle added, you now have 3");
    assert.equal(shelfEntryFromVerdict(verdict, { captureId: "c1", now: 1 })?.quantity, 3);
    const first = verdictAfterCreate({ id: "1", quantity: 1 }, card, edits, "owned");
    assert.equal(savedNotice(first)?.text, "Added to your collection");
  });
  it("says what is left after an undo", () => {
    const saved = { text: "x", display: "OPI — Red" };
    assert.equal(undoneNotice(saved, { status: "owned", quantity: 2 }).text, "Undone, you still have 2");
    assert.equal(undoneNotice(saved, { status: "wishlist", quantity: 0 }).text, "Undone, back on your wishlist");
    assert.equal(undoneNotice(saved, null).text, "Undone, not saved");
  });
});

describe("savedNotice (#675)", () => {
  it("names what a save did, when the card has nothing left to ask", () => {
    assert.deepEqual(
      savedNotice({ kind: "added", display: "OPI — Red", shadeId: "1", priorOwnership: "none" }),
      { text: "Added to your collection", display: "OPI — Red", shadeId: "1" },
    );
    assert.deepEqual(
      savedNotice({ kind: "checked", relationship: "wishlisted", wishlistedNow: true, display: "OPI — Red", gtin: "" }),
      { text: "Saved to your wishlist", display: "OPI — Red" },
    );
  });

  it("is nothing for a card the user still has to read or answer", () => {
    assert.equal(savedNotice({ kind: "checked", relationship: "wishlisted", display: "x", gtin: "" }), null);
    assert.equal(
      savedNotice({ kind: "owned", display: "x", inventoryItemId: "1", previousQuantity: 1, quantity: 2 }),
      null,
    );
  });
});
