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
  squareName,
  squareStyle,
  squaresToFill,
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

describe("buildGapMap", () => {
  it("counts every owned polish once, so the squares, the total and the lists agree", () => {
    // Two different polishes of the very same color are two polishes.
    const map = buildGapMap([
      polish({ vendorHex: RED }),
      polish({ vendorHex: RED.toLowerCase() }),
      polish({ detectedHex: NAVY }),
      polish({ vendorHex: RED, status: "wishlist" }),
      polish({ vendorHex: RED, status: "archived" }),
    ]);
    assert.equal(map.placed.length, 3);
    assert.equal(map.analysis.cells.reduce((sum, cell) => sum + cell.count, 0), 3);
    for (const cell of map.analysis.cells) {
      assert.equal(map.placed.filter((item) => item.squareKey === gapCellKey(cell)).length, cell.count);
    }
    assert.equal(map.states.size, 40);
    assert.equal(map.states.get("reds:dark-medium"), "covered");
    assert.equal([...map.states.values()].filter((state) => state === "none").length, map.analysis.missing.length);
    assert.equal([...map.states.values()].filter((state) => state === "few").length, 1);
  });

  it("uses a color guessed from the name only without a measured one, and marks it", () => {
    const map = buildGapMap([
      polish({ name: "Measured", detectedHex: NAVY, nameHex: RED }),
      polish({ name: "Guessed", nameHex: RED }),
    ]);
    assert.deepEqual(
      map.placed.map((item) => [item.polish.name, item.squareKey, item.estimated]),
      [["Guessed", "reds:dark-medium", true], ["Measured", "blues-teals:dark", false]]
    );
  });

  it("reports polishes without a color instead of dropping them silently", () => {
    const map = buildGapMap([polish({}), polish({ vendorHex: "red" }), polish({ vendorHex: RED })]);
    assert.equal(map.withoutColor, 2);
    assert.equal(map.placed.length, 1);
  });
});

describe("squaresToFill", () => {
  it("leaves out squares the catalog has only guessed colors, or nothing, for", () => {
    const map = buildGapMap([polish({ vendorHex: RED })]);
    const squares = {
      "blues-teals:light": { available: 20, measured: 20 },
      "greens:light": { available: 90, measured: 0 },
      "yellows-golds:dark": { available: 0, measured: 0 },
    };
    assert.deepEqual(squaresToFill(map, squares).map(gapCellKey), ["blues-teals:light"]);
  });
  it("leaves out every square of a color family that is not for the user, and fills up with others", () => {
    const map = buildGapMap([polish({ vendorHex: RED })]);
    const few = { available: 10, measured: 10 };
    const squares = Object.fromEntries(
      LIGHTNESS_BAND_ORDER.flatMap((band) => [
        [`yellows-golds:${band}`, { available: 90, measured: 90 }],
        [`greens:${band}`, few],
        [`blues-teals:${band}`, few],
      ])
    );
    assert.ok(squaresToFill(map, squares).some((cell) => cell.hueFamily === "yellows-golds"));
    const rest = squaresToFill(map, squares, ["yellows-golds"]);
    assert.equal(rest.length, 6);
    assert.ok(rest.every((cell) => cell.hueFamily !== "yellows-golds"));
  });
});

describe("squares in words", () => {
  const cell = { hueFamily: "reds", lightnessBand: "dark" } as const;
  it("says the color, how dark and how many", () => {
    assert.equal(squareLabel({ ...cell, count: 3 }, "covered"), "Reds, dark: 3 owned");
    assert.equal(squareLabel({ ...cell, count: 1 }, "few"), "Reds, dark: 1 owned, just a few");
    assert.equal(squareLabel({ ...cell, count: 0 }, "none"), "Reds, dark: 0 owned, none yet");
  });
  it("names a square for a heading", () => {
    assert.equal(squareName({ hueFamily: "blues-teals", lightnessBand: "medium-light" }), "Medium light blues/teals");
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
  it("measures contrast as WCAG does", () => {
    assert.equal(Math.round(contrastRatio("#000000", "#FFFFFF")), 21);
    assert.equal(contrastRatio("#777777", "#FFFFFF").toFixed(2), "4.48");
  });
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
