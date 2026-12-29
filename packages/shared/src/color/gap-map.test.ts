import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import { analyzeCollectionGaps, gapCellKey, gapCellToSeedHex, HUE_FAMILY_ORDER, LIGHTNESS_BAND_ORDER } from "./gaps";
import { contrastRatio, placePolishes, readableTextOn, squareName, squarePlace, squareStates, squaresToFill } from "./gap-map";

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

function gapMap(polishes: Polish[]) {
  const { placed, withoutColor } = placePolishes(polishes);
  const analysis = analyzeCollectionGaps(placed.map((item) => item.hex));
  return { placed, withoutColor, analysis, states: squareStates(analysis) };
}

describe("placePolishes and squareStates", () => {
  it("counts every owned polish once, so the squares, the total and the lists agree", () => {
    // Two different polishes of the very same color are two polishes.
    const map = gapMap([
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
    const map = gapMap([
      polish({ name: "Measured", detectedHex: NAVY, nameHex: RED }),
      polish({ name: "Guessed", nameHex: RED }),
    ]);
    assert.deepEqual(
      map.placed.map((item) => [item.polish.name, item.squareKey, item.estimated]),
      [["Guessed", "reds:dark-medium", true], ["Measured", "blues-teals:dark", false]]
    );
  });

  it("reports polishes without a color instead of dropping them silently", () => {
    const map = gapMap([polish({}), polish({ vendorHex: "red" }), polish({ vendorHex: RED })]);
    assert.equal(map.withoutColor, 2);
    assert.equal(map.placed.length, 1);
  });

  it("leaves out toppers and coats, which are no color of the collection", () => {
    const { placed, withoutColor } = placePolishes([
      polish({ name: "Red", vendorHex: RED, productCategory: "color" }),
      polish({ vendorHex: RED, productCategory: "topper" }),
      polish({ productCategory: "base_coat" }),
    ]);
    assert.deepEqual([placed.map((p) => p.polish.name), withoutColor], [["Red"], 0]);
  });

  it("lists them by brand and name", () => {
    const { placed } = placePolishes([polish({ brand: "Zoya", name: "B", vendorHex: RED }), polish({ brand: "Zoya", name: "A", vendorHex: NAVY }), polish({ brand: "Essie", name: "Z", vendorHex: RED })]);
    assert.deepEqual(placed.map((p) => `${p.polish.brand} ${p.polish.name}`), ["Essie Z", "Zoya A", "Zoya B"]);
  });
});

describe("squaresToFill", () => {
  it("leaves out squares the catalog has only guessed colors, or nothing, for", () => {
    const analysis = analyzeCollectionGaps([RED]);
    const squares = {
      "blues-teals:light": { available: 20, measured: 20 },
      "greens:light": { available: 90, measured: 0 },
      "yellows-golds:dark": { available: 0, measured: 0 },
    };
    assert.deepEqual(squaresToFill(analysis, squares).map(gapCellKey), ["blues-teals:light"]);
  });
  it("leaves out every square of a color family that is not for the user, and fills up with others", () => {
    const analysis = analyzeCollectionGaps([RED]);
    const few = { available: 10, measured: 10 };
    const squares = Object.fromEntries(
      LIGHTNESS_BAND_ORDER.flatMap((band) => [
        [`yellows-golds:${band}`, { available: 90, measured: 90 }],
        [`greens:${band}`, few],
        [`blues-teals:${band}`, few],
      ])
    );
    assert.ok(squaresToFill(analysis, squares).some((cell) => cell.hueFamily === "yellows-golds"));
    const rest = squaresToFill(analysis, squares, ["yellows-golds"]);
    assert.equal(rest.length, 6);
    assert.ok(rest.every((cell) => cell.hueFamily !== "yellows-golds"));
  });
});

describe("squares in words", () => {
  it("names a square for a heading", () => {
    assert.equal(squareName({ hueFamily: "blues-teals", lightnessBand: "medium-light" }), "Medium light blues/teals");
  });
  it("says where a square is", () => assert.equal(squarePlace({ hueFamily: "reds", lightnessBand: "dark-medium" }), "Reds, medium dark"));
});

describe("text on a square", () => {
  it("measures contrast as WCAG does", () => {
    assert.equal(Math.round(contrastRatio("#000000", "#FFFFFF")), 21);
    assert.equal(contrastRatio("#777777", "#FFFFFF").toFixed(2), "4.48");
  });
  it("is at least 4.5:1 on all 40 colors a covered square can have", () => {
    for (const hueFamily of HUE_FAMILY_ORDER) {
      for (const lightnessBand of LIGHTNESS_BAND_ORDER) {
        const fill = gapCellToSeedHex(hueFamily, lightnessBand);
        assert.ok(contrastRatio(fill, readableTextOn(fill)) >= 4.5, `${hueFamily} ${lightnessBand} ${fill}`);
      }
    }
    assert.deepEqual(["#FFFFFF", "#1A0A0A"].map(readableTextOn), ["#000000", "#FFFFFF"]);
  });
});
