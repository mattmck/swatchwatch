import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import type { Look, LookStep } from "./recommend";
import { withChosenSwaps } from "./swaps";

const polish = (id: string, status?: Polish["status"]) =>
  ({ id, brand: "Brand", name: `Shade ${id}`, vendorHex: "#C2185B", status }) as Polish;
const mine = polish("1", "owned");
const other = polish("2", "owned");
const toBuy = polish("3");

function step(label: string, own: Polish | null, alternatives: Polish[] = []): LookStep {
  const source = !own ? "template" : own.status === "owned" ? "owned" : "catalog";
  return { role: label === "Base" ? "base" : "accent", label, targetHex: "#C2185B", hex: "#C2185B", polish: own, source, distance: null, alternatives };
}
const look = (...steps: LookStep[]): Look => ({
  templateId: "berry-gradient",
  name: "Berry Gradient",
  description: "",
  difficulty: "easy",
  minutes: 30,
  steps,
  ownedSteps: steps.filter((s) => s.source === "owned").length,
  missingSteps: steps.filter((s) => s.source !== "owned").length,
});
const owned = new Map([mine, other].map((p) => [p.id, p]));
const to2 = { templateId: "berry-gradient", stepIn: () => 1, polishId: "2" };

describe("withChosenSwaps", () => {
  it("goes on again when catalog rows change the look it was made in", () => {
    for (const recommended of [null, toBuy]) {
      const [swapped] = withChosenSwaps([look(step("Base", mine), step("Accent nail", recommended, [other]))], [to2], owned);
      assert.equal(swapped.steps[1].polish?.id, "2");
      assert.equal(swapped.ownedSteps, 2);
    }
  });

  it("offers the recommended polish first, also one to buy, and choosing it takes the swap off", () => {
    const recommended = look(step("Base", mine), step("Accent nail", toBuy, [other, mine]));
    assert.deepEqual(withChosenSwaps([recommended], [to2], owned)[0].steps[1].alternatives.map((p) => p.id), ["3", "1"]);
    const own = look(step("Base", mine), step("Accent nail", other));
    assert.equal(withChosenSwaps([own], [to2], owned)[0], own);
  });

  it("changes nothing for a polish no longer owned, a step the look does not have, or another look", () => {
    const recommended = look(step("Base", mine), step("Accent nail", toBuy, [other]));
    assert.equal(withChosenSwaps([recommended], [to2], new Map())[0], recommended);
    assert.equal(withChosenSwaps([recommended], [{ ...to2, stepIn: () => -1 }], owned)[0], recommended);
    assert.equal(withChosenSwaps([recommended], [{ ...to2, templateId: "other" }], owned)[0], recommended);
  });

  it("keeps the swaps of two steps", () => {
    const both = withChosenSwaps([look(step("Base", other), step("Tip", toBuy))], [to2, { ...to2, stepIn: () => 0, polishId: "1" }], owned)[0];
    assert.deepEqual(both.steps.map((s) => s.polish?.id), ["1", "2"]);
  });
});
