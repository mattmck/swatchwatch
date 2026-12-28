import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HexLabel, HexLabelRequest, ShadeExtraColor } from "swatchwatch-shared";
import {
  draftOf,
  draftProblem,
  draftRequest,
  removeThermal,
  saveThermal,
  suggestedMain,
  swapStates,
  type LabeledItem,
  type ThermalDraft,
  type ThermalLabelApi,
} from "./thermal-label";

const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
const point = (x: number) => ({ x, y: 0.5, size: 9, imageWidth: 100, imageHeight: 100 });
const pick = (hex: string, imageId = "1", x = 0.2) => ({ hex, imageId, method: "canvas" as const, samplePoint: point(x) });
const draft: ThermalDraft = { cold: pick(PLUM), warm: pick(PINK, "2", 0.8) };

const item = (overrides: Partial<LabeledItem> = {}): LabeledItem => ({
  shadeId: "10",
  label: null,
  extraColor: null,
  vendorHex: null,
  vendorHexSource: null,
  detectedHex: "#52264E",
  nameHex: null,
  ...overrides,
});

/** The label routes, for one shade: what users see, and the saved label. */
function fakeApi(start: LabeledItem) {
  let next = 900;
  const state = { shade: { ...start }, original: { ...start }, promotions: 0 };
  const toLabel = (request: HexLabelRequest, id: string): HexLabel => {
    const extra = request.extraColor;
    return {
      trainingSampleId: id,
      shadeId: request.shadeId,
      hex: request.hex ?? null,
      unreliable: false,
      imageId: request.imageId ?? null,
      note: request.note ?? null,
      method: request.method ?? null,
      samplePoint: request.samplePoint ?? null,
      extraColor: extra ? { imageId: null, method: null, samplePoint: null, ...extra } : null,
      labeledByUserId: null,
      labeledAt: "",
    };
  };
  const answer = () => ({
    shadeId: "10",
    vendorHex: state.shade.vendorHex,
    vendorHexSource: state.shade.vendorHexSource,
    promotedLabelId: null,
    vendorHexPrevious: null,
    extraColor: state.shade.extraColor,
    changed: true,
  });
  const api: ThermalLabelApi = {
    saveHexLabel: async (request) => {
      const previous = state.shade.label;
      const label = toLabel(request, previous?.trainingSampleId ?? String(next++));
      state.shade.label = label;
      return { label, previous };
    },
    deleteHexLabel: async () => {
      state.shade.label = null;
    },
    promoteHexLabel: async () => {
      const { hex, extraColor } = state.shade.label!;
      state.promotions += 1;
      const shown: ShadeExtraColor | null = extraColor && {
        hex: extraColor.hex, role: extraColor.role, setAt: "", checkedAt: null, checkedBy: null,
      };
      state.shade = { ...state.shade, vendorHex: hex, vendorHexSource: "manual_label", extraColor: shown };
      return answer();
    },
    undoVendorHexPromotion: async () => {
      state.shade = { ...state.shade, vendorHex: null, vendorHexSource: null, extraColor: null };
      return answer();
    },
  };
  return { api, state };
}

describe("the draft", () => {
  it("says what is still missing", () => {
    assert.match(draftProblem({ cold: null, warm: null })!, /cold color and the warm/);
    assert.match(draftProblem({ ...draft, warm: null })!, /warm/);
    assert.match(draftProblem({ ...draft, cold: null })!, /cold/);
    assert.match(draftProblem({ cold: pick(PLUM), warm: pick("#4E224A") })!, /almost the same/);
    assert.equal(draftProblem(draft), null);
  });

  it("keeps the color the polish has now as the main one", () => {
    assert.equal(suggestedMain(draft, item()), "cold");
    assert.equal(suggestedMain(draft, item({ detectedHex: "#F0BEBE" })), "warm");
    assert.equal(suggestedMain(draft, item({ detectedHex: null })), "cold");
  });

  it("is sent with the main color first, and opens again as it was", () => {
    const request = draftRequest(item(), draft, "warm")!;
    assert.deepEqual([request.hex, request.imageId, request.extraColor], [PINK, "2", { ...draft.cold, role: "cold" }]);
    assert.equal(draftRequest(item(), { ...draft, cold: null }, "warm"), null);
  });

  it("starts from what users see when that did not come from the label", () => {
    const extraColor = { hex: PINK, role: "warm" as const, setAt: "", checkedAt: null, checkedBy: null };
    const opened = draftOf(item({ vendorHex: PLUM, extraColor }));
    assert.deepEqual([opened.main, opened.draft.cold?.hex, opened.draft.warm?.hex], ["cold", PLUM, PINK]);
    assert.equal(draftOf(item()).main, null);
  });
});

describe("save, change, remove, and the one Undo of each", () => {
  const seen = (shade: LabeledItem) => [shade.vendorHex, shade.extraColor && `${shade.extraColor.hex} ${shade.extraColor.role}`];

  it("a first label: Undo leaves nothing behind", async () => {
    const { api, state } = fakeApi(item());
    const undo = await saveThermal(api, item(), draftRequest(item(), draft, "cold")!);
    assert.deepEqual(seen(state.shade), [PLUM, `${PINK} warm`]);
    assert.deepEqual(draftOf(state.shade), { draft, main: "cold" });
    await undo();
    assert.deepEqual(state.shade, item());
  });

  it("cold and warm swapped: Undo brings back the pair before, points and all", async () => {
    const { api, state } = fakeApi(item());
    await saveThermal(api, item(), draftRequest(item(), draft, "cold")!);
    const before = { ...state.shade };
    const undo = await saveThermal(api, before, draftRequest(before, swapStates(draft), "warm")!);
    assert.deepEqual(seen(state.shade), [PLUM, `${PINK} cold`]);
    await undo();
    assert.deepEqual(seen(state.shade), [PLUM, `${PINK} warm`]);
    assert.deepEqual(draftOf(state.shade), { draft, main: "cold" });
  });

  it("removed: Undo shows both again", async () => {
    const { api, state } = fakeApi(item());
    await saveThermal(api, item(), draftRequest(item(), draft, "cold")!);
    const undo = await removeThermal(api, { ...state.shade });
    assert.deepEqual(seen(state.shade), [null, null]);
    await undo();
    assert.deepEqual(seen(state.shade), [PLUM, `${PINK} warm`]);
  });

  it("a first color promoted earlier stays when the second one is undone", async () => {
    const { api, state } = fakeApi(item());
    await api.saveHexLabel({ shadeId: "10", hex: PLUM, extraColor: null });
    await api.promoteHexLabel("900");
    const before = { ...state.shade };
    const undo = await saveThermal(api, before, draftRequest(before, draft, "cold")!);
    await undo();
    assert.deepEqual(state.shade, before);
  });
});
