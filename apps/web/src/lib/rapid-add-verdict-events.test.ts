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
  return { events, funnel, outcomes: () => events.map((e) => `${e.properties.kind}:${e.properties.outcome}`) };
}

describe("verdictEvent", () => {
  it("carries the verdict kind and the outcome", () => {
    assert.deepEqual(verdictEvent(notOwned, "shown", { barcodeEngine: "native", frames: 2 }), {
      name: "rapid_add.verdict",
      properties: { kind: "checked", outcome: "shown", relationship: "notOwned", barcodeEngine: "native", frames: 2 },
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
    });
  });

  it("never carries the shade, its color, its ids or the barcode", () => {
    for (const verdict of [notOwned, owned, added, countedAnother, nearDupe]) {
      const event = verdictEvent(verdict, "added", { barcodeEngine: "zxing", frames: 3 });
      assert.deepEqual(Object.keys(event.properties).sort(), ["barcodeEngine", "frames", "kind", "outcome", "relationship"]);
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
    assert.deepEqual(events, [
      {
        name: "rapid_add.verdict",
        properties: { kind: "checked", outcome: "shown", relationship: "notOwned", barcodeEngine: null, frames: 2 },
      },
      {
        name: "rapid_add.verdict",
        properties: { kind: "checked", outcome: "added", relationship: "notOwned", barcodeEngine: null, frames: 2 },
      },
    ]);
  });

  it("reports wishlisted and skipped the same way", () => {
    const { funnel, outcomes } = recorder();
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "wishlisted");
    funnel.shown(nearDupe);
    funnel.outcome(nearDupe, "skipped");
    funnel.shown(createCard);
    funnel.outcome(createCard, "added");
    assert.deepEqual(outcomes(), [
      "checked:shown",
      "checked:wishlisted",
      "near_dupe:shown",
      "near_dupe:skipped",
      "create_card:shown",
      "create_card:added",
    ]);
  });

  it("reports each verdict's outcome once", () => {
    const { funnel, outcomes } = recorder();
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "added");
    // A retry, "Scan next" on the result card, a late response: none of them counts again.
    funnel.outcome(notOwned, "added");
    funnel.outcome(notOwned, "skipped");
    assert.deepEqual(outcomes(), ["checked:shown", "checked:added"]);
  });

  it("ignores an outcome for a verdict that is not the one waiting", () => {
    const { funnel, outcomes } = recorder();
    funnel.outcome(notOwned, "skipped");
    funnel.outcome(null, "skipped");
    funnel.shown(notOwned);
    // The card after Wishlist is a new object: "I bought it" on it is not a second outcome.
    funnel.outcome({ ...notOwned, relationship: "wishlisted", wishlistedNow: true }, "added");
    // An Add of the scan before, landing after the next verdict is up.
    funnel.outcome(owned, "added");
    assert.deepEqual(outcomes(), ["checked:shown"]);
  });

  it("follows a pick with the verdict of the chosen shade", () => {
    const { funnel, outcomes } = recorder();
    funnel.shown(pick);
    funnel.outcome(pick, "picked");
    funnel.shown(notOwned);
    funnel.outcome(notOwned, "skipped");
    assert.deepEqual(outcomes(), ["pick:shown", "pick:picked", "checked:shown", "checked:skipped"]);
  });

  it("counts a verdict finalize already saved as added, and never as skipped", () => {
    const { funnel, outcomes } = recorder();
    funnel.shown(added, { frames: 1 });
    funnel.outcome(added, "skipped");
    funnel.shown(countedAnother);
    assert.deepEqual(outcomes(), ["added:shown", "added:added", "owned:shown", "owned:added"]);
  });

  it("credits an Add that runs through finalize to the card that was tapped", () => {
    const { events, funnel, outcomes } = recorder();
    funnel.shown(owned, { barcodeEngine: "native", frames: 1 });
    // Add another bottle → finalize → the "counted another bottle" verdict.
    funnel.shown(countedAnother, { barcodeEngine: "native", frames: 1 });
    funnel.outcome(countedAnother, "skipped");
    // The result card is not a second verdict: one shown, one outcome.
    assert.deepEqual(outcomes(), ["checked:shown", "checked:added"]);
    assert.equal(events[1].properties.relationship, "owned");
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
