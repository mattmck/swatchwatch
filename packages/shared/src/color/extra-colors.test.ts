import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { colorDistance } from "./oklab";
import {
  areTwoColors,
  describeTwoColors,
  isThermal,
  nearestDistance,
  twoColors,
  type ExtraColor,
} from "./extra-colors";

const PLUM = "#4B1F47";
const PINK = "#F4C2C2";
const thermal = (extra: ExtraColor[] | null, first = PLUM) => ({ vendorHex: first, extraColors: extra });
const warmPink: ExtraColor = { hex: PINK, role: "warm" };

describe("nearestDistance", () => {
  it("is the display color's distance for a polish with one color", () => {
    for (const extra of [null, [], undefined]) {
      assert.deepEqual(nearestDistance({ detectedHex: PLUM, extraColors: extra }, PINK), {
        distance: colorDistance(PLUM, PINK),
        role: null,
      });
    }
  });

  it("goes by the nearer color and says which state it is", () => {
    assert.deepEqual(nearestDistance(thermal([warmPink]), "#F4C2C4"), {
      distance: colorDistance(PINK, "#F4C2C4"),
      role: "warm",
    });
    assert.equal(nearestDistance(thermal([warmPink]), PLUM)?.role, null);
  });

  it("the first color wins a tie", () => {
    assert.deepEqual(nearestDistance(thermal([{ hex: PLUM, role: "warm" }]), PINK), {
      distance: colorDistance(PLUM, PINK),
      role: null,
    });
  });

  it("a polish without a usable display color has no distance, even with an extra color", () => {
    assert.equal(nearestDistance({ extraColors: [warmPink] }, PINK), null);
    assert.equal(nearestDistance({ vendorHex: "pink", extraColors: [warmPink] }, PINK), null);
  });
});

describe("twoColors", () => {
  it("names the display color's state as the other one", () => {
    assert.deepEqual(twoColors(thermal([warmPink])), {
      first: { hex: PLUM, state: "cold" },
      extra: { hex: PINK, state: "warm" },
    });
    assert.equal(twoColors(thermal([{ hex: PINK, role: "cold" }]))?.first.state, "warm");
  });

  it("is null for one color, no display color, or two that are drawn as one", () => {
    assert.equal(twoColors(thermal(null)), null);
    assert.equal(twoColors({ extraColors: [warmPink] }), null);
    assert.equal(areTwoColors(PLUM, "#4E224A"), false);
    assert.equal(twoColors(thermal([{ hex: "#4E224A", role: "warm" }])), null);
  });
});

describe("words", () => {
  it("say both colors and when they show", () => {
    assert.equal(describeTwoColors(twoColors(thermal([warmPink]))!), "Dark purple when cold, pale pink when warm");
  });

  it("do not call two different colors the same", () => {
    const both = twoColors({ vendorHex: "#1E3A8A", extraColors: [{ hex: "#1B2A5C", role: "warm" }] })!;
    assert.equal(describeTwoColors(both), "Dark blue when cold, another dark blue when warm");
  });
});

describe("isThermal", () => {
  it("goes by the polish's own finishes, never a guess", () => {
    assert.equal(isThermal({ finishes: ["shimmer", "thermal"] }), true);
    assert.equal(isThermal({ finish: "thermal", finishes: [] }), true);
    assert.equal(isThermal({ finish: "thermal", finishes: ["creme"] }), false);
    assert.equal(isThermal({ detectedFinishes: ["thermal"] } as never), false);
  });
});
