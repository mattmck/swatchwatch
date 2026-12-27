import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { colorDistance, generateHarmonyColors, type CatalogColor } from "swatchwatch-shared";
import { oklchToHex } from "./color-utils";
import { chartCells, chartTips, matchesFor, startingTips } from "./catalog-chart";

/** 28 hues, light to dark, then ten greys: what a full catalog's sample looks like. */
const FULL: CatalogColor[] = [
  ...Array.from({ length: 28 }, (_, hue) =>
    [0.85, 0.72, 0.6, 0.48, 0.35].map((L) => ({ hex: oklchToHex({ L, C: 0.1, h: 15 + (hue * 360) / 28 }), finishes: ["creme"] }))
  ).flat(),
  ...Array.from({ length: 10 }, (_, step) => ({ hex: oklchToHex({ L: 0.95 - step * 0.09, C: 0, h: 0 }), finishes: [] })),
];

describe("chartCells", () => {
  it("fills every place from a full sample", () => {
    const cells = chartCells(FULL);
    assert.equal(cells.length, 150);
    assert.ok(cells.every(Boolean));
  });

  it("paints a small catalog's colors once each, spread over the chart", () => {
    const few = FULL.filter((_, index) => index % 10 === 0);
    const cells = chartCells(few);
    const painted = cells.flatMap((cell, index) => (cell ? [index] : []));
    assert.equal(cells.length, 150);
    assert.equal(painted.length, few.length);
    assert.ok(painted.at(-1)! > 130, "the last hues are not left bare");
    assert.ok(painted.every((index) => Math.floor(index / 5) % 3 === 2), "only in columns a phone shows too");
  });

  it("stays bare without colors", () => {
    assert.ok(chartCells([]).every((cell) => cell === null));
  });
});

describe("matchesFor", () => {
  const tips = chartTips(FULL);

  it("never offers a grey, even when one is the closest", () => {
    const navy = { hex: "#173788", paint: "creme", estimated: false } as const;
    const yellow = { hex: "#F5D90A", paint: "creme", estimated: false } as const;
    const target = generateHarmonyColors(navy.hex, "complementary")[0]!;
    const grey = { hex: "#4B4445", paint: "creme", estimated: false } as const;
    assert.ok(colorDistance(grey.hex, target) < colorDistance(yellow.hex, target));
    assert.deepEqual(matchesFor(navy, "complementary", [navy, grey, yellow], 1), [yellow]);
  });

  it("gives the closest real colors to each harmony color, none twice and never the pick itself", () => {
    for (const from of startingTips(tips, 10)) {
      for (const harmony of ["analogous", "complementary", "triadic"] as const) {
        const matches = matchesFor(from, harmony, tips, 2);
        const targets = generateHarmonyColors(from.hex, harmony);
        assert.equal(matches.length, targets.length * 2);
        assert.equal(new Set([from, ...matches].map((tip) => tip.hex)).size, matches.length + 1);
        const best = Math.min(...tips.filter((tip) => tip.hex !== from.hex).map((tip) => colorDistance(tip.hex, targets[0]!)));
        assert.equal(colorDistance(matches[0]!.hex, targets[0]!), best);
      }
    }
  });
});
