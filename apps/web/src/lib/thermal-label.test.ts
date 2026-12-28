import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { HexLabel } from "swatchwatch-shared";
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
  detectedHex: "#52264E",
  nameHex: null,
  images: [{ imageId: "1" }, { imageId: "2" }],
  ...overrides,
});

describe("the draft", () => {
  it("asks for codes where there is no picture to tap", () => {
    assert.match(draftProblem({ cold: null, warm: null }, false)!, /^Type the code/);
  });

  it("keeps a color whose picture is gone, without its point, so it can be swapped and saved", () => {
    const extraColor = { hex: PINK, role: "warm" as const, setAt: "", checkedAt: null, checkedBy: null };
    const label: HexLabel = {
      trainingSampleId: "9", shadeId: "10", hex: PLUM, unreliable: false, note: null, imageId: "1", method: "canvas", samplePoint: point(0.2),
      extraColor: { ...draft.warm!, role: "warm" }, labeledByUserId: null, labeledAt: "",
    };
    const labeled = (imageIds: string[]) =>
      draftOf(item({ vendorHex: PLUM, extraColor, label, images: imageIds.map((imageId) => ({ imageId })) }));
    assert.deepEqual(labeled(["1", "2"]), { draft, main: "cold" });
    const { draft: left, main } = labeled(["1"]);
    assert.deepEqual(left, { cold: draft.cold, warm: { ...draft.warm, imageId: null, samplePoint: null } });
    assert.equal(draftRequest(item(), swapStates(left), main!)!.extraColor?.hex, PLUM);
    assert.equal(draftRequest(item(), swapStates(left), "cold")!.imageId, null, "no picture the API would refuse");
  });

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

describe("save and remove, and the one Undo of each", () => {
  /** The three calls as the server answers them: each keeps what it replaced, and nothing else is asked of it. */
  function fakeApi(start: unknown) {
    const state = { now: start, calls: [] as string[] };
    const before: unknown[] = [];
    const change = (call: string, next: unknown) => {
      state.calls.push(call);
      before.push(state.now);
      state.now = next;
      return { shadeId: "10", extraColor: null, undoId: String(before.length) };
    };
    const api: ThermalLabelApi = {
      saveThermalColors: async (shadeId, request) => change(`save ${shadeId}`, request),
      removeThermalColor: async (shadeId) =>
        state.now === null ? { shadeId, extraColor: null, undoId: null } : change(`remove ${shadeId}`, null),
      undoThermalColors: async (shadeId, undoId) => {
        state.calls.push(`undo ${shadeId} ${undoId}`);
        state.now = before[Number(undoId) - 1];
        return { shadeId, extraColor: null, undoId: null };
      },
    };
    return { api, state };
  }
  const request = draftRequest(item(), draft, "cold")!;

  it("a save is one call, and its Undo gives back whatever was there", async () => {
    const { api, state } = fakeApi("what was there");
    const undo = await saveThermal(api, request);
    assert.equal(state.now, request);
    await undo!();
    assert.equal(state.now, "what was there");
    assert.deepEqual(state.calls, ["save 10", "undo 10 1"]);
  });

  it("a removal never sends a color, so it can promote none", async () => {
    const { api, state } = fakeApi("two colors");
    await (await removeThermal(api, "10"))!();
    assert.equal(state.now, "two colors");
    assert.deepEqual(state.calls, ["remove 10", "undo 10 1"]);
  });

  it("offers no Undo when there was nothing to remove", async () => {
    assert.equal(await removeThermal(fakeApi(null).api, "10"), null);
  });
});
