import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeCollectionGaps,
  classifyHexToGapCell,
  gapCellKey,
  GAP_HUE_META,
  gapCellToSeedHex,
  HUE_FAMILY_ORDER,
  LIGHTNESS_BAND_ORDER,
  parseGapCellKey,
  recommendFillableGapCells,
  recommendGapCells,
  sortGapCellsByGridOrder,
} from "./gaps";
import { clampChromaToSrgb, clampOklchToSrgb, isOklchInSrgb } from "./gamut";
import { classifyHexColorFamily, hexToOklch } from "./color-family";

const GAP_LIGHTNESS_SEED_FOR_TEST = { dark: 0.24, "dark-medium": 0.38, medium: 0.52, "medium-light": 0.7, light: 0.86 } as const;

describe("classifyHexToGapCell", () => {
  it("bins known colors", () => {
    assert.deepEqual(classifyHexToGapCell("#FFFFFF"), { hueFamily: "neutrals", lightnessBand: "light" });
    assert.deepEqual(classifyHexToGapCell("#000000"), { hueFamily: "neutrals", lightnessBand: "dark" });
    assert.equal(classifyHexToGapCell("#008B8B")?.hueFamily, "blues-teals");
    assert.equal(classifyHexToGapCell("#0000FF")?.hueFamily, "blues-teals");
    assert.equal(classifyHexToGapCell("#00AA00")?.hueFamily, "greens");
  });
  it("files a color where a person would look for it (#804)", () => {
    const expected: Record<string, string[]> = {
      reds: ["#FF0000", "#C8102E", "#5E1224", "#4A0E0E"], // true red, OPI red, bordeaux, oxblood
      "oranges-corals": ["#FF7F50", "#FF8C00", "#B7410E", "#FFCBA4", "#4B2E20"], // coral, orange, rust, peach, chocolate
      "yellows-golds": ["#FFF44F", "#E1AD01", "#D4AF37"], // lemon, mustard, gold
      greens: ["#A4DE02", "#6B7B2A", "#046307", "#AAF0D1"], // lime, olive, emerald, mint
      "blues-teals": ["#008080", "#87CEEB", "#4169E1", "#1B2A4E", "#8E9BEF"], // teal, sky, royal, navy, periwinkle
      "purples-violets": ["#7F00FF", "#C3B1E1"], // violet, lavender
      "pinks-magentas": ["#FF69B4", "#F4C2C2", "#C2187A", "#C08081"], // hot, baby, magenta, dusty rose
      neutrals: ["#0B0B0B", "#FAFAF7", "#C0C0C0", "#B8ADA0"], // black, white, silver, greige
    };
    for (const [family, hexes] of Object.entries(expected)) {
      for (const hex of hexes) assert.equal(classifyHexToGapCell(hex)?.hueFamily, family, hex);
    }
  });
  it("agrees with the color filters on red, yellow, green, teal and blue", () => {
    const same: Record<string, string> = {
      red: "reds", yellow: "yellows-golds", green: "greens", teal: "blues-teals", blue: "blues-teals",
    };
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 15) {
        for (let b = 0; b < 256; b += 15) {
          const hex = `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
          const cell = classifyHexToGapCell(hex);
          const family = classifyHexColorFamily(hex) as string;
          if (!same[family] || cell?.hueFamily === "neutrals") continue;
          assert.equal(cell?.hueFamily, same[family], `${hex} is ${family}`);
        }
      }
    }
  });
  it("rejects invalid hexes", () => {
    assert.equal(classifyHexToGapCell("red"), null);
    assert.equal(classifyHexToGapCell("#FFF"), null);
  });
});

describe("gapCellToSeedHex", () => {
  // A seed is a muted color of the family's hue at every lightness, so a pale red reads as nude and
  // a dark yellow as brown: classifyHexColorFamily is asserted against these allowed sets rather
  // than equality; the cell round trip below is the real contract.
  const ALLOWED_COLOR_FAMILIES: Record<string, string[]> = {
    reds: ["red", "nude"],
    "oranges-corals": ["brown", "nude"],
    "yellows-golds": ["brown", "nude"],
    greens: ["green"],
    "blues-teals": ["blue", "teal"],
    "purples-violets": ["purple"],
    "pinks-magentas": ["purple", "pink"],
    neutrals: ["black", "grey", "white"],
  };

  it("every cell's seed is a valid in-gamut hex that classifies back into its own cell", () => {
    for (const hueFamily of HUE_FAMILY_ORDER) {
      for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
        const hex = gapCellToSeedHex(hueFamily, lightnessBand);
        assert.match(hex, /^#[0-9A-F]{6}$/, `${hueFamily}:${lightnessBand}`);
        assert.deepEqual(classifyHexToGapCell(hex), { hueFamily, lightnessBand }, `${hueFamily}:${lightnessBand} ${hex}`);
        const family = classifyHexColorFamily(hex);
        assert.ok(
          ALLOWED_COLOR_FAMILIES[hueFamily].includes(family as string),
          `${hueFamily}:${lightnessBand} ${hex} -> ${family}`,
        );
      }
    }
  });

  it("keeps the band's lightness and the family's hue (chroma is what gets clamped)", () => {
    for (const hueFamily of HUE_FAMILY_ORDER) {
      const hue = GAP_HUE_META[hueFamily].hue;
      if (hue === null) continue;
      for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
        const hex = gapCellToSeedHex(hueFamily, lightnessBand);
        const { L, C, h } = hexToOklch(hex);
        assert.ok(Math.abs(L - GAP_LIGHTNESS_SEED_FOR_TEST[lightnessBand]) < 0.01, `${hex} L=${L}`);
        assert.ok(C > 0.04, `${hex} stays chromatic, C=${C}`);
        const dh = Math.min(Math.abs(h - hue), 360 - Math.abs(h - hue));
        assert.ok(dh < 3, `${hex} hue ${h} vs ${hue}`);
      }
    }
  });

  it("dark yellows-golds keeps its hue instead of clipping toward orange", () => {
    const hex = gapCellToSeedHex("yellows-golds", "dark");
    assert.deepEqual(classifyHexToGapCell(hex), { hueFamily: "yellows-golds", lightnessBand: "dark" });
    assert.ok(Math.abs(hexToOklch(hex).h - 92) < 3);
  });

  it("neutral seeds are achromatic", () => {
    for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
      const hex = gapCellToSeedHex("neutrals", lightnessBand);
      assert.deepEqual(classifyHexToGapCell(hex), { hueFamily: "neutrals", lightnessBand });
    }
  });
});

describe("clampOklchToSrgb", () => {
  it("leaves in-gamut colors untouched", () => {
    assert.equal(clampChromaToSrgb(0.6, 0.05, 130), 0.05);
  });
  it("lowers chroma of out-of-gamut colors into gamut keeping L and h", () => {
    const lab = clampOklchToSrgb(0.24, 0.09, 52);
    assert.ok(isOklchInSrgb(0.24, Math.hypot(lab.a, lab.b), 52));
    assert.ok(Math.hypot(lab.a, lab.b) < 0.09);
    assert.equal(lab.L, 0.24);
    const wild = clampChromaToSrgb(0.5, 0.4, 330);
    assert.ok(wild > 0 && wild < 0.4 && isOklchInSrgb(0.5, wild, 330));
  });
  it("gives zero chroma at black, white and for non-positive chroma", () => {
    assert.equal(clampChromaToSrgb(0, 0.1, 10), 0);
    assert.equal(clampChromaToSrgb(1, 0.1, 10), 0);
    assert.equal(clampChromaToSrgb(0.5, -1, 10), 0);
  });
});

describe("analyzeCollectionGaps", () => {
  it("lists all 40 cells, missing and thin", () => {
    const a = analyzeCollectionGaps(["#FF0000", "#FF0000", "#FF0000", "#FF0000", "#008B8B"]);
    assert.equal(a.cells.length, 40);
    assert.equal(a.cells.reduce((s, c) => s + c.count, 0), 5);
    assert.equal(a.missing.length, 38);
    assert.equal(a.underrepresented.length, 1);
    assert.equal(a.underrepresented[0].hueFamily, "blues-teals");
  });
  it("ignores invalid hexes in counts", () => {
    const a = analyzeCollectionGaps(["nope"]);
    assert.equal(a.missing.length, 40);
  });
});

describe("keys, order and recommendations", () => {
  it("round-trips keys", () => {
    const key = gapCellKey({ hueFamily: "greens", lightnessBand: "dark" });
    assert.deepEqual(parseGapCellKey(key), { hueFamily: "greens", lightnessBand: "dark" });
    assert.equal(parseGapCellKey("greens:nope"), null);
    assert.equal(parseGapCellKey("a:b:c"), null);
    assert.equal(parseGapCellKey(null), null);
  });
  it("sorts lightness row first", () => {
    const sorted = sortGapCellsByGridOrder([
      { hueFamily: "neutrals", lightnessBand: "dark", count: 0 },
      { hueFamily: "reds", lightnessBand: "light", count: 0 },
      { hueFamily: "greens", lightnessBand: "dark", count: 0 },
    ]);
    assert.deepEqual(sorted.map(gapCellKey), ["greens:dark", "neutrals:dark", "reds:light"]);
  });
  it("recommends missing first (grid order) then thin emptiest first", () => {
    const hexes = Array.from({ length: 80 }, () => "#FF0000").concat(["#008B8B"]);
    const rec = recommendGapCells(analyzeCollectionGaps(hexes), 3);
    assert.equal(rec.length, 3);
    assert.ok(rec.every((c) => c.count === 0));
    const all = recommendGapCells(analyzeCollectionGaps(hexes), 100);
    assert.equal(all[all.length - 1].count, 1);
  });
});

describe("recommendFillableGapCells", () => {
  const RED = "#8B1A1A"; // reds, dark-medium
  const NUDE = "#E8D5C4"; // neutrals, light
  const supply = { "reds:dark-medium": 100, "neutrals:light": 300, "blues-teals:light": 200, "greens:medium": 50 };
  const keys = (hexes: string[], limit?: number) =>
    recommendFillableGapCells(analyzeCollectionGaps(hexes), supply, limit).map(gapCellKey);

  it("names only cells the catalog can fill, and not a thin one that already holds its share", () => {
    assert.deepEqual(keys([RED]), ["neutrals:light", "blues-teals:light", "greens:medium"]);
    assert.deepEqual(recommendFillableGapCells(analyzeCollectionGaps([RED]), {}), []);
  });
  it("follows the collection: what one person lacks another has", () => {
    assert.equal(keys([NUDE, NUDE, NUDE])[0], "blues-teals:light");
    assert.ok(!keys([NUDE, NUDE, NUDE]).includes("neutrals:light"));
  });
  it("puts a large collection's biggest hole before a rare empty cell", () => {
    // 200 reds and one nude: nudes are far below their share, and medium greens are empty but rare.
    const order = keys([...Array<string>(200).fill(RED), NUDE]);
    assert.ok(order.indexOf("neutrals:light") < order.indexOf("greens:medium"), order.join(", "));
  });
  it("suggests nothing to a collection with a few of what the catalog hardly has", () => {
    // Ten polishes per cell, but four dark golds; the catalog has one dark gold among thousands.
    const golds = "yellows-golds:dark-medium";
    const all = analyzeCollectionGaps([]).cells.map(gapCellKey);
    const hexes = analyzeCollectionGaps([]).cells.flatMap((cell) =>
      Array<string>(gapCellKey(cell) === golds ? 4 : 10).fill(gapCellToSeedHex(cell.hueFamily, cell.lightnessBand))
    );
    const analysis = analyzeCollectionGaps(hexes);
    assert.deepEqual(analysis.underrepresented.map(gapCellKey), [golds]);
    const catalog = Object.fromEntries(all.map((key) => [key, key === golds ? 1 : 200]));
    assert.deepEqual(recommendFillableGapCells(analysis, catalog), []);
    // The same four are a gap when the catalog is full of them.
    assert.deepEqual(recommendFillableGapCells(analysis, { ...catalog, [golds]: 400 }).map(gapCellKey), [golds]);
  });
  it("stops at the limit", () => {
    assert.equal(keys([RED], 2).length, 2);
  });
});
