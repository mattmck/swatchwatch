import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureCheckResponse } from "swatchwatch-shared";
import type {
  AddedVerdict,
  CheckedVerdict,
  CreateCardVerdict,
  NearDupeVerdict,
  OwnedVerdict,
  PickVerdict,
} from "./capture-verdict";
import { VERDICT_EVENT, createVerdictFunnel, isSavingVerdict, verdictEvent } from "./rapid-add-verdict-events";

const notOwned: CheckedVerdict = {
  kind: "checked",
  relationship: "notOwned",
  display: "OPI — Big Apple Red",
  shadeId: "10",
  hex: "#c1121f",
  gtin: "",
};
const owned: CheckedVerdict = { ...notOwned, relationship: "owned", quantity: 2 };
const added: AddedVerdict = { kind: "added", display: "OPI — Big Apple Red", shadeId: "10", priorOwnership: "none" };
const countedAnother: OwnedVerdict = {
  kind: "owned",
  display: "OPI — Big Apple Red",
  inventoryItemId: "7",
  shadeId: "10",
  previousQuantity: 1,
  quantity: 2,
};
const pick: PickVerdict = { kind: "pick", candidates: [], brandConflict: null, check: {} as CaptureCheckResponse };
const createCard = { kind: "create_card", brandConflict: null, card: {} } as CreateCardVerdict;
const nearDupe = { kind: "near_dupe", display: "OPI — Big Apple Red", shadeId: "10", gtin: "" } as NearDupeVerdict;

function recorder() {
  const events: { name: string; properties: Record<string, string | number | null> }[] = [];
  const funnel = createVerdictFunnel((name, properties) => events.push({ name, properties }));
  return {
    events,
    funnel,
    /** `<seq>:<kind>:<outcome>` per event, in the order sent. */
    sent: () => events.map((e) => `${e.properties.seq}:${e.properties.kind}:${e.properties.outcome}`),
  };
}

/** A second bottle's verdict: the same shade data in a new object, as a new scan produces. */
function another(verdict: CheckedVerdict): CheckedVerdict {
  return { ...verdict };
}

describe("verdictEvent", () => {
  it("carries the verdict kind and the outcome", () => {
    assert.deepEqual(verdictEvent(notOwned, "shown", { barcodeEngine: "native", frames: 2 }, 4), {
      name: "rapid_add.verdict",
      properties: {
        kind: "checked",
        outcome: "shown",
        relationship: "notOwned",
        barcodeEngine: "native",
        frames: 2,
        seq: 4,
      },
    });
    assert.equal(VERDICT_EVENT, "rapid_add.verdict");
  });

  it("sends the relationship only for a checked verdict", () => {
    assert.equal(verdictEvent(owned, "added").properties.relationship, "owned");
    assert.equal(verdictEvent(added, "shown").properties.relationship, null);
    assert.deepEqual(verdictEvent(pick, "picked").properties, {
      kind: "pick",
      outcome: "picked",
      relationship: null,
      barcodeEngine: null,
      frames: 0,
      seq: 0,
    });
  });

  it("never carries the shade, its color, its ids or the barcode", () => {
    for (const verdict of [notOwned, owned, added, countedAnother, nearDupe]) {
      const event = verdictEvent(verdict, "added", { barcodeEngine: "zxing", frames: 3 }, 1);
      assert.deepEqual(Object.keys(event.properties).sort(), [
        "barcodeEngine",
        "frames",
        "kind",
        "outcome",
        "relationship",
        "seq",
      ]);
      const sent = JSON.stringify(event);
      for (const secret of ["Big Apple Red", "OPI", "#c1121f", '"10"', '"7"']) {
        assert.ok(!sent.includes(secret), `${secret} must not be sent`);
      }
    }
  });
});

describe("createVerdictFunnel", () => {
  it("sends one event when a verdict is shown and one for its outcome", () => {
    const { events, funnel } = recorder();
    funnel.shown(notOwned, { barcodeEngine: null, frames: 2 });
    funnel.outcome(notOwned, "added");
    const properties = { kind: "checked", relationship: "notOwned", barcodeEngine: null, frames: 2, seq: 1 };
    assert.deepEqual(events, [
      { name: "rapid_add.verdict", properties: { ...properties, outcome: "shown" } },
      { name: "rapid_add.verdict", properties: { ...properties, outcome: "added" } },
    ]);
  });

  it("reports wishlisted and skipped the same way, each verdict under its own number", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "wishlisted");
    funnel.shown(nearDupe);
    funnel.outcome(nearDupe, "skipped");
    funnel.shown(createCard);
    funnel.outcome(createCard, "added");
    assert.deepEqual(sent(), [
      "1:checked:shown",
      "1:checked:wishlisted",
      "2:near_dupe:shown",
      "2:near_dupe:skipped",
      "3:create_card:shown",
      "3:create_card:added",
    ]);
  });

  it("sends shown once for the same verdict", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned, { frames: 2 });
    funnel.shown(notOwned, { frames: 2 });
    funnel.outcome(notOwned, "skipped");
    // Shown again after its outcome: still the same verdict, and no second outcome.
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "added");
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:skipped"]);
  });

  it("reports each verdict's outcome once", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "added");
    // A retry, "Scan next" on the result card, a second response: none of them counts again.
    funnel.outcome(notOwned, "added");
    funnel.outcome(notOwned, "skipped");
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:added"]);
  });

  it("ignores an outcome for a verdict that was never shown", () => {
    const { funnel, sent } = recorder();
    funnel.outcome(notOwned, "skipped");
    funnel.outcome(null, "skipped");
    funnel.undone(null);
    funnel.shown(notOwned);
    // The card after Wishlist is a new object: "I bought it" on it is not a second outcome.
    funnel.outcome({ ...notOwned, relationship: "wishlisted", wishlistedNow: true }, "added");
    assert.deepEqual(sent(), ["1:checked:shown"]);
  });

  it("follows a pick with the verdict of the chosen shade", () => {
    const { funnel, sent } = recorder();
    funnel.shown(pick);
    funnel.outcome(pick, "picked");
    // A second tap on the list while the first answer was being checked.
    funnel.outcome(pick, "picked");
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "skipped");
    assert.deepEqual(sent(), ["1:pick:shown", "1:pick:picked", "2:checked:shown", "2:checked:skipped"]);
  });

  it("credits a slow guided Add to its own bottle after the next verdict is up", () => {
    const { events, funnel, sent } = recorder();
    const bottleA = another(notOwned);
    const bottleB = another(owned);
    funnel.shown(bottleA, { frames: 2 });
    // Add is tapped, then Scan next while the request is on its way; bottle B is scanned.
    funnel.shown(bottleB, { frames: 3 });
    funnel.outcome(bottleA, "added");
    funnel.outcome(bottleB, "skipped");
    assert.deepEqual(sent(), ["1:checked:shown", "2:checked:shown", "1:checked:added", "2:checked:skipped"]);
    // Bottle A's outcome carries bottle A's own data, not what is on screen.
    assert.equal(events[2].properties.relationship, "notOwned");
    assert.equal(events[2].properties.frames, 2);
    assert.equal(events[3].properties.relationship, "owned");
  });

  it("counts a slow save that fails after the user moved on as a skip of its own bottle", () => {
    const { funnel, sent } = recorder();
    const bottleA = another(notOwned);
    const bottleB = another(notOwned);
    funnel.shown(bottleA);
    funnel.shown(bottleB);
    funnel.outcome(bottleA, "skipped");
    funnel.outcome(bottleB, "added");
    assert.deepEqual(sent(), ["1:checked:shown", "2:checked:shown", "1:checked:skipped", "2:checked:added"]);
  });

  it("counts a verdict finalize saved by itself as shown and added, never as skipped", () => {
    const { funnel, sent } = recorder();
    funnel.finalized(added, { frames: 1 }, null);
    funnel.outcome(added, "skipped");
    funnel.finalized(countedAnother, {}, undefined);
    assert.deepEqual(sent(), ["1:added:shown", "1:added:added", "2:owned:shown", "2:owned:added"]);
  });

  it("shows a not-found answer from finalize as a verdict of its own", () => {
    const { funnel, sent } = recorder();
    const notFound = { kind: "add", evidence: {} } as const;
    funnel.finalized(notFound, { frames: 2 }, null);
    funnel.outcome(notFound, "skipped");
    assert.deepEqual(sent(), ["1:add:shown", "1:add:skipped"]);
  });

  it("credits an Add that runs through finalize to the card that was tapped", () => {
    const { events, funnel, sent } = recorder();
    funnel.shown(owned, { barcodeEngine: "native", frames: 1 });
    // Add another bottle → finalize → the "counted another bottle" card.
    funnel.finalized(countedAnother, { barcodeEngine: "native", frames: 1 }, owned);
    funnel.outcome(countedAnother, "skipped");
    // The result card is not a second verdict: one shown, one outcome.
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:added"]);
    assert.equal(events[1].properties.relationship, "owned");
  });

  it("credits a slow finalize Add to its own bottle, not to the verdict now on screen", () => {
    const { funnel, sent } = recorder();
    const bottleA = another(notOwned);
    const bottleB = another(notOwned);
    funnel.shown(bottleA, { frames: 1 });
    // Scan next during the finalize request, then bottle B's verdict; A's result lands after it.
    funnel.shown(bottleB, { frames: 2 });
    funnel.finalized(added, { frames: 2 }, bottleA);
    assert.deepEqual(sent(), ["1:checked:shown", "2:checked:shown", "1:checked:added"]);
    // Bottle B still has its own outcome to give.
    funnel.outcome(bottleB, "wishlisted");
    assert.deepEqual(sent().slice(3), ["2:checked:wishlisted"]);
  });

  it("sends nothing more when finalize runs for a card that already has its outcome", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "wishlisted");
    funnel.finalized(added, {}, notOwned);
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:wishlisted"]);
  });

  it("reports I didn't buy another as undone, once, on the card that was added", () => {
    const { funnel, sent } = recorder();
    // Guided path: Add another bottle, then the result card with the undo.
    funnel.shown(owned);
    funnel.outcome(owned, "added");
    funnel.follows(countedAnother, owned);
    funnel.undone(countedAnother);
    funnel.undone(countedAnother);
    funnel.outcome(countedAnother, "skipped");
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:added", "1:checked:undone"]);
  });

  it("reports undone on the finalize path too", () => {
    const { funnel, sent } = recorder();
    // Finalize counted another bottle by itself.
    funnel.finalized(countedAnother, {}, null);
    funnel.undone(countedAnother);
    // Add another bottle on a card, through finalize.
    const result = { ...countedAnother };
    funnel.shown(owned);
    funnel.finalized(result, {}, owned);
    funnel.undone(result);
    assert.deepEqual(sent(), [
      "1:owned:shown",
      "1:owned:added",
      "1:owned:undone",
      "2:checked:shown",
      "2:checked:added",
      "2:checked:undone",
    ]);
  });

  it("keeps the add of a card whose finalize result loads late or not at all", () => {
    const { funnel, sent } = recorder();
    funnel.shown(owned);
    // Finalize answered "matched": the add is recorded before its result card is loaded.
    funnel.outcome(owned, "added");
    // Loading the result failed after the user moved on: not a skip.
    funnel.outcome(owned, "skipped");
    // A retry loads the result card: no second add, and its undo still belongs to the card.
    const result = { ...countedAnother };
    funnel.finalized(result, {}, owned);
    funnel.undone(result);
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:added", "1:checked:undone"]);
  });

  it("counts a near-dupe link followed with nothing on its way as a skip", () => {
    const { funnel, sent } = recorder();
    funnel.shown(nearDupe);
    funnel.left(nearDupe, false);
    assert.deepEqual(sent(), ["1:near_dupe:shown", "1:near_dupe:skipped"]);
  });

  it("leaves the outcome to a save that is on its way when a near-dupe link is followed", () => {
    const { funnel, sent } = recorder();
    funnel.shown(nearDupe);
    // Add anyway is tapped, then a dupe link while the request is on its way; the add lands.
    funnel.left(nearDupe, true);
    assert.deepEqual(sent(), ["1:near_dupe:shown"]);
    funnel.outcome(nearDupe, "added");
    funnel.saveFailed(nearDupe, false);
    assert.deepEqual(sent(), ["1:near_dupe:shown", "1:near_dupe:added"]);
  });

  it("counts a save that fails after a near-dupe link was followed as a skip", () => {
    const { funnel, sent } = recorder();
    funnel.shown(nearDupe);
    funnel.left(nearDupe, true);
    // No new scan started (the link left the page), and the request failed: nothing was saved.
    funnel.saveFailed(nearDupe, false);
    funnel.saveFailed(nearDupe, false);
    assert.deepEqual(sent(), ["1:near_dupe:shown", "1:near_dupe:skipped"]);
  });

  // The three saves a near-dupe card can start, each failing after a dupe link was followed.
  for (const [path, landed] of [
    ["guided Add anyway", "added"],
    ["Add to wishlist", "wishlisted"],
    ["Add anyway through finalize", "added"],
  ] as const) {
    it(`${path}: a failure after the link is a skip, a save that lands keeps its outcome`, () => {
      const failing = recorder();
      const failed = { ...nearDupe };
      failing.funnel.shown(failed);
      failing.funnel.left(failed, true);
      failing.funnel.saveFailed(failed, false);
      assert.deepEqual(failing.sent(), ["1:near_dupe:shown", "1:near_dupe:skipped"]);

      const landing = recorder();
      const saved = { ...nearDupe };
      landing.funnel.shown(saved);
      landing.funnel.left(saved, true);
      landing.funnel.outcome(saved, landed);
      assert.deepEqual(landing.sent(), ["1:near_dupe:shown", `1:near_dupe:${landed}`]);
    });
  }

  it("keeps the add of a finalize that saved the match when loading its result fails after the link", () => {
    const { funnel, sent } = recorder();
    funnel.shown(nearDupe);
    funnel.left(nearDupe, true);
    // Finalize answered matched (saved), then loading the result card failed.
    funnel.outcome(nearDupe, "added");
    funnel.saveFailed(nearDupe, false);
    assert.deepEqual(sent(), ["1:near_dupe:shown", "1:near_dupe:added"]);
  });

  it("sends nothing for a save that fails while the user is still on the card", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.saveFailed(notOwned, false);
    assert.deepEqual(sent(), ["1:checked:shown"]);
    // Try again works, and counts.
    funnel.outcome(notOwned, "added");
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:added"]);
  });

  it("counts a save that fails after the next scan started as a skip, and ignores one never shown", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.saveFailed(notOwned, true);
    funnel.saveFailed(another(notOwned), true);
    funnel.saveFailed(null, true);
    funnel.left(null, false);
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:skipped"]);
  });

  it("does not report undone for a verdict that was not added", () => {
    const { funnel, sent } = recorder();
    funnel.shown(notOwned);
    funnel.undone(notOwned);
    funnel.outcome(notOwned, "skipped");
    funnel.undone(notOwned);
    assert.deepEqual(sent(), ["1:checked:shown", "1:checked:skipped"]);
  });
});

describe("isSavingVerdict", () => {
  it("is true while an add, wishlist or create request is on its way", () => {
    for (const busy of ["finalizing", "resolving", "wishlisting", "creating"] as const) {
      assert.equal(isSavingVerdict(busy), true, busy);
    }
    for (const busy of [null, "starting", "checking", "answering", "undoing", "skipping"] as const) {
      assert.equal(isSavingVerdict(busy), false, String(busy));
    }
  });
});
