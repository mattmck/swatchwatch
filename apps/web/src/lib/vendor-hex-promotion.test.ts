import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HexLabel, HexLabelQueueItem } from "swatchwatch-shared";
import { applyPromotionResponse, promotedSecondColor, vendorHexPromotionState } from "./vendor-hex-promotion";

const label: HexLabel = {
  trainingSampleId: "9",
  shadeId: "5",
  hex: "#ABCDEF",
  unreliable: false,
  imageId: null,
  note: null,
  method: "canvas",
  samplePoint: null,
  extraColor: null,
  labeledByUserId: "1",
  labeledAt: "2026-10-19T00:00:00.000Z",
};

const item: HexLabelQueueItem = {
  shadeId: "5",
  brand: "Brand",
  name: "Shade",
  finishes: [],
  finishesSource: "rule",
  productCategory: "color",
  productCategorySource: "rule",
  vendorHex: "#111111",
  detectedHex: "#121212",
  nameHex: null,
  hexAgreement: 0.2,
  detectedHexConfidence: null,
  detectedHexMethod: null,
  flagged: true,
  images: [],
  vendorText: null,
  label,
  vendorHexSource: "vendor",
  promotedLabelId: null,
  vendorHexPrevious: null,
  extraColor: null,
};

const promoted: HexLabelQueueItem = {
  ...item,
  vendorHex: "#ABCDEF",
  vendorHexSource: "manual_label",
  promotedLabelId: "9",
  vendorHexPrevious: "#111111",
};

describe("vendorHexPromotionState", () => {
  it("offers nothing without a saved approved label", () => {
    assert.equal(vendorHexPromotionState({ ...item, label: null }).kind, "none");
    assert.equal(vendorHexPromotionState({ ...item, label: { ...label, unreliable: true, hex: null } }).kind, "none");
  });

  it("offers a saved approved label", () => {
    assert.deepEqual(vendorHexPromotionState(item), { kind: "available", labelId: "9", hex: "#ABCDEF" });
  });

  it("shows a promoted label with the hex Undo restores", () => {
    assert.deepEqual(vendorHexPromotionState(promoted), {
      kind: "promoted",
      labelId: "9",
      hex: "#ABCDEF",
      previous: "#111111",
    });
  });

  it("flags a promoted label re-saved with another hex as stale", () => {
    const state = vendorHexPromotionState({ ...promoted, label: { ...label, hex: "#FEDCBA" } });
    assert.equal(state.kind, "stale");
  });

  it("offers only Undo for a color an admin set without a label: deleted since, or typed in shade review (#1158)", () => {
    assert.equal(vendorHexPromotionState({ ...promoted, label: null, promotedLabelId: null }).kind, "orphaned");
    const unreliable = { ...label, unreliable: true, hex: null };
    assert.equal(vendorHexPromotionState({ ...promoted, label: unreliable, promotedLabelId: null }).kind, "orphaned");
  });

  it("offers a label saved after that color, so the shade can still be labeled (#1158)", () => {
    assert.deepEqual(vendorHexPromotionState({ ...promoted, vendorHex: "#C2185B", promotedLabelId: null }), {
      kind: "stale",
      labelId: "9",
      hex: "#ABCDEF",
      promotedHex: "#C2185B",
      previous: "#111111",
    });
  });

  it("offers no change for a label with the color the shade already has, wherever that came from (#1158)", () => {
    for (const promotedLabelId of [null, "8"]) {
      assert.equal(vendorHexPromotionState({ ...promoted, promotedLabelId }).kind, "promoted");
    }
  });
});

it("a label whose second color users do not see yet is stale (#1070)", () => {
  const extraColor = { hex: "#F4C2C2", role: "warm" as const, imageId: null, method: null, samplePoint: null };
  const relabeled = { ...promoted, finishes: ["thermal"], label: { ...label, extraColor } };
  assert.equal(promotedSecondColor(relabeled)?.hex, "#F4C2C2", "the question names it");
  const noThermal = { ...relabeled, finishes: ["creme"] };
  assert.equal(promotedSecondColor(noThermal), null, "on any other polish it is not published");
  assert.equal(vendorHexPromotionState(noThermal).kind, "promoted");
  assert.equal(vendorHexPromotionState(relabeled).kind, "stale");
  const shown = { hex: "#F4C2C2", role: "warm" as const, setAt: "", checkedAt: null, checkedBy: null };
  assert.equal(vendorHexPromotionState({ ...relabeled, extraColor: shown }).kind, "promoted");
});

describe("applyPromotionResponse", () => {
  it("merges the new vendor hex state and clears the stale agreement", () => {
    const next = applyPromotionResponse(item, {
      shadeId: "5",
      vendorHex: "#ABCDEF",
      vendorHexSource: "manual_label",
      promotedLabelId: "9",
      vendorHexPrevious: "#111111",
      extraColor: null,
      changed: true,
    });
    assert.equal(vendorHexPromotionState(next).kind, "promoted");
    assert.equal(next.hexAgreement, null);
    assert.equal(next.flagged, false);
  });

  it("ignores a response for another shade", () => {
    const next = applyPromotionResponse(item, { ...promoted, shadeId: "6", changed: true } as never);
    assert.equal(next, item);
  });
});
