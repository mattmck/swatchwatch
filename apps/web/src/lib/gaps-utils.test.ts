import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clampOklchToSrgb,
  gapCellKey,
  gapCellToSeedHex,
  HUE_FAMILY_ORDER,
  LIGHTNESS_BAND_ORDER,
  oklabToHex,
  type Polish,
} from "swatchwatch-shared";
import {
  buildGapMap,
  contrastRatio,
  gapSearchHref,
  gapsHref,
  OPEN_SQUARE_TOKENS,
  parseGapCellParam,
  readableTextOn,
  squareLabel,
  squareStyle,
} from "../app/(app)/polishes/gaps/gaps-utils";
import { parseColorSearchState } from "./color-search-url";

let nextId = 1;
function polish(overrides: Partial<Polish>): Polish {
  const id = String(nextId++);
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "Zoya",
    name: `Shade ${id}`,
    color: "",
    status: "owned",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}
const RED = "#8B1A1A"; // reds, medium dark
const NAVY = "#1B2A4E"; // blues/teals

// The map's rules are tested in `packages/shared/src/color/gap-map.test.ts`.
describe("buildGapMap", () => {
  it("puts the shared rules together: every polish on a square, the squares' states and what has no color", () => {
    const map = buildGapMap([polish({ vendorHex: RED }), polish({ vendorHex: RED }), polish({ detectedHex: NAVY }), polish({})]);
    assert.equal(map.analysis.cells.reduce((sum, cell) => sum + cell.count, 0), map.placed.length);
    assert.deepEqual([map.placed.length, map.withoutColor, map.states.get("reds:dark-medium")], [3, 1, "covered"]);
  });
});

describe("squares in words", () => {
  const cell = { hueFamily: "reds", lightnessBand: "dark" } as const;
  it("says the color, how dark and how many", () => {
    assert.equal(squareLabel({ ...cell, count: 3 }, "covered"), "Reds, dark: 3 owned");
    assert.equal(squareLabel({ ...cell, count: 1 }, "few"), "Reds, dark: 1 owned, just a few");
    assert.equal(squareLabel({ ...cell, count: 0 }, "none"), "Reds, dark: 0 owned, none yet");
  });
});

/** `--token: oklch(L C h)` of a theme block in globals.css, as a hex. */
function themeColor(theme: ":root" | ".dark", token: string): string {
  const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
  const start = css.indexOf(`\n${theme} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  const match = block.match(new RegExp(`--${token}: oklch\\(([\\d.]+) ([\\d.]+) ([\\d.]+)\\);`));
  assert.ok(match, `${theme} --${token}`);
  return oklabToHex(clampOklchToSrgb(Number(match[1]), Number(match[2]), Number(match[3])));
}

describe("contrast of the numbers on the map", () => {
  it("is at least 4.5:1 on all 40 colors a covered square can have", () => {
    for (const hueFamily of HUE_FAMILY_ORDER) {
      for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
        const fill = gapCellToSeedHex(hueFamily, lightnessBand);
        const style = squareStyle({ hueFamily, lightnessBand }, "covered");
        assert.deepEqual(style, { backgroundColor: fill, color: readableTextOn(fill) });
        assert.ok(contrastRatio(fill, readableTextOn(fill)) >= 4.5, `${hueFamily} ${lightnessBand} ${fill}`);
      }
    }
  });
  it("is at least 4.5:1 on the other squares in both themes", () => {
    for (const theme of [":root", ".dark"] as const) {
      for (const state of ["none", "few"] as const) {
        const { surface, text } = OPEN_SQUARE_TOKENS[state];
        const ratio = contrastRatio(themeColor(theme, surface), themeColor(theme, text));
        assert.ok(ratio >= 4.5, `${theme} ${state}: ${ratio.toFixed(2)}`);
      }
    }
  });
});

describe("links", () => {
  it("keeps the selected square in the URL and ignores one that does not exist", () => {
    assert.equal(gapsHref(null), "/polishes/gaps");
    assert.equal(gapsHref("reds:dark"), "/polishes/gaps?cell=reds%3Adark");
    assert.equal(parseGapCellParam("reds:dark"), "reds:dark");
    for (const value of [null, undefined, "", "reds", "reds:pale", "x:dark", "reds:dark:1"]) {
      assert.equal(parseGapCellParam(value), null);
    }
  });
  it("opens Color Search on the square's color with a way back to it", () => {
    const url = new URL(gapSearchHref({ hueFamily: "reds", lightnessBand: "dark" }), "http://localhost");
    const state = parseColorSearchState(url.searchParams);
    assert.equal(url.pathname, "/polishes/search");
    assert.equal(state.color, gapCellToSeedHex("reds", "dark"));
    assert.equal(state.returnTo, "/polishes/gaps?cell=reds%3Adark");
  });
});
