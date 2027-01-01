import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lookHand, type HandStep } from "./look-hand";

const step = (role: HandStep["role"], label: string, hex: string): HandStep => ({ role, label, hex });
const BASE = step("base", "Base", "#111111");
const hexes = (steps: HandStep[]) => lookHand(steps).map((nail) => nail.hex);

describe("lookHand", () => {
  it("has five nails in the base color, and the accents on ring, middle and index", () => {
    const [a, b] = [step("accent", "Accent nail", "#AA0000"), step("accent", "Second accent", "#00BB00")];
    assert.deepEqual(hexes([BASE]), Array(5).fill("#111111"));
    assert.deepEqual(hexes([BASE, a]), ["#111111", "#111111", "#111111", "#AA0000", "#111111"]);
    assert.deepEqual(hexes([BASE, a, b]), ["#111111", "#111111", "#00BB00", "#AA0000", "#111111"]);
  });

  it("paints tips and blends over the base, and not on the accent nail", () => {
    const tips = lookHand([BASE, step("accent", "Tip", "#FFFFFF"), step("accent", "Accent nail", "#AA0000")]);
    assert.deepEqual(tips.map((nail) => Boolean(nail.art)), [true, true, true, false, true]);
    assert.match(String(tips[0].art?.backgroundImage), /^radial-gradient.*#FFFFFF/);
    const fade = lookHand([BASE, step("accent", "Gradient", "#C2185B"), step("accent", "Nebula", "#FFFFFF")]);
    assert.match(String(fade[4].art?.backgroundImage), /^radial-gradient.*#FFFFFF.*linear-gradient.*#C2185B/);
  });

  it("puts a topper over every nail, and draws no look without a step", () => {
    assert.deepEqual(lookHand([BASE, step("topper", "Topper", "#C0C0C0")]).map((nail) => nail.topped), Array(5).fill(true));
    assert.deepEqual(lookHand([]), []);
  });
});
