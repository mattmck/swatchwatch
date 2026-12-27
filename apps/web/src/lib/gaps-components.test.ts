import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Polish } from "swatchwatch-shared";
import { analyzeCollectionGaps } from "@/lib/color-utils";
import {
  CellMatchesList,
  GapGrid,
  type CellBoundPolish,
} from "../app/(app)/polishes/gaps/gaps-components";
import { cellKey } from "../app/(app)/polishes/gaps/gaps-utils";

function polish(overrides: Partial<Polish>): Polish {
  return {
    id: "1",
    shadeId: "1",
    userId: "1",
    brand: "Zoya",
    name: "Default",
    color: "Default",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function boundPolish(id: string): CellBoundPolish {
  return {
    polish: polish({ id, brand: `Brand-${id}`, name: `Shade-${id}` }),
    colorHex: "#AA11CC",
    hueFamily: "reds",
    lightnessBand: "medium",
    owned: true,
  };
}

describe("CellMatchesList", () => {
  it("delegates visible item selection to injected helper", () => {
    const items = [boundPolish("1"), boundPolish("2")];
    let calls = 0;

    const html = renderToStaticMarkup(
      createElement(CellMatchesList, {
        title: "Test",
        items,
        emptyLabel: "None",
        resolveVisibleItems: (input: CellBoundPolish[], maxVisible = 6) => {
          calls += 1;
          assert.equal(maxVisible, 6);
          assert.equal(input.length, 2);
          return [];
        },
      }),
    );

    assert.equal(calls, 1);
    assert.equal((html.match(/\/polishes\/detail\?id=/g) ?? []).length, 0);
    assert.match(html, /None/);
  });
});

describe("GapGrid", () => {
  it("has one button per hue and lightness, saying the color, the count and how covered it is", () => {
    const { cells, missing, underrepresented } = analyzeCollectionGaps(["#AA1122", "#112233"]);
    const html = renderToStaticMarkup(
      createElement(GapGrid, {
        cellsByKey: new Map(cells.map((cell) => [cellKey(cell), cell])),
        missingKeys: new Set(missing.map(cellKey)),
        thinKeys: new Set(underrepresented.map(cellKey)),
        selectedCellKey: "greens:light",
        onSelect: () => {},
      })
    );
    const labels = [...html.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((match) => match[1]);
    assert.equal(labels.length, 40);
    assert.ok(labels.includes("Light greens: 0 colors, missing"));
    assert.equal(labels.filter((label) => label.includes(": 1 color,")).length, 2);
    assert.equal((html.match(/aria-pressed="true"/g) ?? []).length, 1);
  });
});
