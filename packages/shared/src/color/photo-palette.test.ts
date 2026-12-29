import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ExtractedColor } from "../types/color-match";
import { normalizeHexColor } from "./hex-reconciliation";
import {
  activeColorGroups,
  activePaletteColors,
  DEFAULT_PALETTE_SELECTION,
  formatFraction,
  hiddenByDefaultCount,
  isHiddenByDefault,
  matchPercent,
  paletteChipState,
  paletteColorKind,
  togglePaletteColor,
} from "./photo-palette";

const RED = "#D01020";
const BLUE = "#1030C0";
const WHITE = "#FFFFFF";
const SKIN = "#E0AC69";

const palette: ExtractedColor[] = [
  { hex: WHITE, fraction: 0.4, kind: "light" },
  { hex: RED, fraction: 0.3, kind: "color" },
  { hex: SKIN, fraction: 0.2, kind: "skin" },
  { hex: BLUE, fraction: 0.1, kind: "color" },
];

describe("photo-match: palette selection", () => {
  it("normalizes hexes with or without #", () => {
    assert.equal(normalizeHexColor("d01020"), RED);
    assert.equal(normalizeHexColor(" #d01020 "), RED);
    assert.equal(normalizeHexColor("red"), null);
    assert.equal(normalizeHexColor(null), null);
  });

  it("uses the API kind, and classifies locally when an older response has none", () => {
    assert.equal(paletteColorKind({ hex: WHITE, kind: "color" }), "color");
    assert.equal(paletteColorKind({ hex: WHITE }), "light");
    assert.equal(paletteColorKind({ hex: SKIN }), "skin");
    assert.equal(paletteColorKind({ hex: RED }), "color");
  });

  it("hides background and skin colors by default", () => {
    assert.deepEqual(activePaletteColors(palette, DEFAULT_PALETTE_SELECTION).map((c) => c.hex), [RED, BLUE]);
    assert.equal(hiddenByDefaultCount(palette, DEFAULT_PALETTE_SELECTION), 2);
    assert.equal(paletteChipState(palette[0], palette, DEFAULT_PALETTE_SELECTION), "hidden");
  });

  it("never hides anything when the whole palette is background / skin", () => {
    const nudeOnWhite: ExtractedColor[] = [
      { hex: WHITE, fraction: 0.6, kind: "light" },
      { hex: SKIN, fraction: 0.4, kind: "skin" },
    ];
    assert.equal(isHiddenByDefault(nudeOnWhite[1], nudeOnWhite), false);
    assert.equal(activePaletteColors(nudeOnWhite, DEFAULT_PALETTE_SELECTION).length, 2);
  });

  it("show all brings the hidden colors back, but not dropped ones", () => {
    const selection = { showAll: true, drop: [BLUE], keep: [] };
    assert.deepEqual(activePaletteColors(palette, selection).map((c) => c.hex), [WHITE, RED, SKIN]);
    assert.equal(hiddenByDefaultCount(palette, selection), 0);
  });

  it("toggling an active chip drops it, toggling again restores it", () => {
    const dropped = togglePaletteColor("d01020", palette, DEFAULT_PALETTE_SELECTION);
    assert.deepEqual(dropped.drop, [RED]);
    assert.deepEqual(activePaletteColors(palette, dropped).map((c) => c.hex), [BLUE]);
    const restored = togglePaletteColor(RED, palette, dropped);
    assert.deepEqual(restored.drop, []);
    assert.deepEqual(activePaletteColors(palette, restored).map((c) => c.hex), [RED, BLUE]);
  });

  it("toggling a hidden chip keeps it; dropping and restoring it again stays kept", () => {
    const kept = togglePaletteColor(SKIN, palette, DEFAULT_PALETTE_SELECTION);
    assert.deepEqual(kept.keep, [SKIN]);
    assert.equal(paletteChipState(palette[2], palette, kept), "active");
    const dropped = togglePaletteColor(SKIN, palette, kept);
    assert.deepEqual(dropped, { showAll: false, drop: [SKIN], keep: [] });
    const back = togglePaletteColor(SKIN, palette, dropped);
    assert.equal(paletteChipState(palette[2], palette, back), "active");
  });

  it("ignores hexes that are not in the palette", () => {
    assert.equal(togglePaletteColor("#123456", palette, DEFAULT_PALETTE_SELECTION), DEFAULT_PALETTE_SELECTION);
    assert.equal(togglePaletteColor("nope", palette, DEFAULT_PALETTE_SELECTION), DEFAULT_PALETTE_SELECTION);
  });
});

describe("photo-match: groups and numbers", () => {
  it("keeps groups of active colors in palette order", () => {
    const active = activePaletteColors(palette, DEFAULT_PALETTE_SELECTION);
    const groups = [WHITE, BLUE.toLowerCase(), SKIN, RED].map((hex) => ({ hex, matches: [] }));
    assert.deepEqual(activeColorGroups(groups, active).map((g) => g.hex), [RED, BLUE.toLowerCase()]);
    assert.deepEqual(activeColorGroups(groups.slice(0, 1), active), [], "a color without an answer is left out");
  });

  it("matchPercent maps distance 0 → 100 and clamps at 0", () => {
    assert.equal(matchPercent(0), 100);
    assert.equal(matchPercent(0.05), 90);
    assert.equal(matchPercent(0.5), 0);
    assert.equal(matchPercent(2), 0);
  });

  it("formatFraction renders whole percents with a <1% floor", () => {
    assert.equal(formatFraction(0.456), "46%");
    assert.equal(formatFraction(0.004), "<1%");
  });
});
