import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CollectionGapCell } from "swatchwatch-shared";
import {
  cellKey,
  gapsHref,
  getGapSearchHref,
  getSeverity,
  getVisibleItems,
  parseGapCellParam,
  shouldShowTruncationSummary,
  sortCellsByGridOrder,
} from "../app/(app)/polishes/gaps/gaps-utils";

function cell(overrides: Partial<CollectionGapCell>): CollectionGapCell {
  return {
    hueFamily: "reds",
    lightnessBand: "medium",
    count: 0,
    ...overrides,
  };
}

describe("cellKey", () => {
  it("builds hue/lightness key", () => {
    assert.equal(cellKey(cell({ hueFamily: "blues-teals", lightnessBand: "light" })), "blues-teals:light");
  });
});

describe("sortCellsByGridOrder", () => {
  it("sorts by lightness first, then hue order, without mutating input", () => {
    const input = [
      cell({ hueFamily: "greens", lightnessBand: "light" }),
      cell({ hueFamily: "reds", lightnessBand: "dark" }),
      cell({ hueFamily: "blues-teals", lightnessBand: "dark" }),
    ];
    const snapshot = [...input];

    const sorted = sortCellsByGridOrder(input);

    assert.deepEqual(
      sorted.map((item) => `${item.hueFamily}:${item.lightnessBand}`),
      ["reds:dark", "blues-teals:dark", "greens:light"],
    );
    assert.deepEqual(input, snapshot);
  });
});

describe("getSeverity", () => {
  it("returns missing first, then thin, then healthy", () => {
    const target = cell({ hueFamily: "reds", lightnessBand: "dark" });
    const key = cellKey(target);

    assert.equal(getSeverity(target, new Set([key]), new Set([key])), "missing");
    assert.equal(getSeverity(target, new Set(), new Set([key])), "thin");
    assert.equal(getSeverity(target, new Set(), new Set()), "healthy");
  });
});

describe("getGapSearchHref", () => {
  it("builds search URL with similar harmony and seed hex without #", () => {
    const href = getGapSearchHref(cell({ hueFamily: "greens", lightnessBand: "dark-medium" }));
    assert.match(href, /^\/polishes\/search\?/);
    const query = new URLSearchParams(href.split("?")[1]);
    assert.equal(query.get("harmony"), "similar");
    assert.match(query.get("color") ?? "", /^[0-9A-F]{6}$/i);
  });
});

describe("component helper extraction", () => {
  it("supports compact list helpers", () => {
    assert.deepEqual(getVisibleItems([1, 2, 3], 2), [1, 2]);
    assert.deepEqual(getVisibleItems([1, 2, 3], 0), []);
    assert.equal(shouldShowTruncationSummary(5, 2), true);
    assert.equal(shouldShowTruncationSummary(2, 2), false);
  });
});

describe("gap map URL state (#348)", () => {
  it("parses a valid cell key", () => {
    assert.equal(parseGapCellParam("greens:dark-medium"), "greens:dark-medium");
    assert.equal(parseGapCellParam("oranges-corals:light"), "oranges-corals:light");
  });

  it("rejects missing, unknown or malformed values", () => {
    for (const value of [null, "", "greens", "greens:", ":light", "teal:light", "greens:bright", "greens:light:x"]) {
      assert.equal(parseGapCellParam(value), null, String(value));
    }
  });

  it("builds the page URL with the selected cell", () => {
    assert.equal(gapsHref(null), "/polishes/gaps");
    assert.equal(gapsHref("greens:dark-medium"), "/polishes/gaps?cell=greens%3Adark-medium");
    const query = new URLSearchParams(gapsHref("blues-teals:light").split("?")[1]);
    assert.equal(parseGapCellParam(query.get("cell")), "blues-teals:light");
  });
});
