import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { colorDistance, generateHarmonyColors, type CatalogColor } from "swatchwatch-shared";
import { oklchToHex } from "./color-utils";
import { BUILT_IN_COLORS, chartTips, matchesFor, startingTips, withLiveColors } from "./catalog-chart";

/** 28 hues, light to dark, then ten greys: what a full catalog's sample looks like. */
const FULL: CatalogColor[] = [
  ...Array.from({ length: 28 }, (_, hue) =>
    [0.85, 0.72, 0.6, 0.48, 0.35].map((L) => ({ hex: oklchToHex({ L, C: 0.1, h: 15 + (hue * 360) / 28 }), finishes: ["creme"] }))
  ).flat(),
  ...Array.from({ length: 10 }, (_, step) => ({ hex: oklchToHex({ L: 0.95 - step * 0.09, C: 0, h: 0 }), finishes: [] })),
];

const hexes = (colors: readonly { hex: string }[]) => colors.map(({ hex }) => hex);

describe("the chart's colors", () => {
  it("has 150 different built-in ones", () => {
    assert.equal(new Set(hexes(BUILT_IN_COLORS)).size, 150);
    for (const hex of hexes(BUILT_IN_COLORS)) assert.match(hex, /^#[0-9A-F]{6}$/);
  });

  it("is always full, with every live color in it, whatever the size of the catalog", () => {
    for (const size of [0, 1, 20, 100, 150]) {
      const live = FULL.slice(0, size);
      const tips = hexes(chartTips(withLiveColors(live)));
      assert.equal(tips.length, 150, `${size} live colors`);
      assert.ok(hexes(live).every((hex) => tips.includes(hex)));
      assert.equal(tips.filter((hex) => hexes(BUILT_IN_COLORS).includes(hex)).length, 150 - size);
    }
  });

  it("stays full when the answer has bad, repeated or too many colors", () => {
    const red = { hex: "#FF0000", finishes: [] };
    for (const live of [[{ hex: "nope", finishes: [] }, { hex: "#FFF", finishes: [] }], [red, red], [...FULL, red]]) {
      const tips = hexes(chartTips(withLiveColors(live)));
      assert.equal(tips.length, 150);
      assert.equal(new Set(tips).size, 150);
    }
  });

  it("puts a live color in the place of the one closest to it", () => {
    const red = { hex: "#FF0000", finishes: [] };
    const colors = withLiveColors([red]);
    const gone = BUILT_IN_COLORS.filter(({ hex }) => !hexes(colors).includes(hex));
    const best = Math.min(...BUILT_IN_COLORS.map(({ hex }) => colorDistance(hex, red.hex)));
    assert.equal(gone.length, 1);
    assert.equal(colorDistance(gone[0]!.hex, red.hex), best);
  });
});

describe("matchesFor", () => {
  const tips = chartTips(BUILT_IN_COLORS);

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
