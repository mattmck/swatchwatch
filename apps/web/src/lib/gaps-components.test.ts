import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Polish } from "swatchwatch-shared";
import { PolishRow, SquareGrid, SuggestionList } from "../app/(app)/polishes/gaps/gaps-components";
import { buildGapMap } from "../app/(app)/polishes/gaps/gaps-utils";

const polish = (id: string, overrides: Partial<Polish> = {}): Polish => ({
  id,
  shadeId: id,
  userId: "1",
  brand: "Zoya",
  name: `Shade ${id}`,
  color: "",
  status: "owned",
  vendorHex: "#4A0E0E",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});
const map = buildGapMap([polish("1"), polish("2"), polish("3")]);
const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];

describe("SquareGrid", () => {
  const html = renderToStaticMarkup(createElement(SquareGrid, { map, selectedKey: "reds:dark", onSelect: () => {} }));
  it("is 40 squares that say their color, their count and which one is selected", () => {
    assert.equal(buttons(html).length, 40);
    const pressed = buttons(html).filter((tag) => tag.includes('aria-pressed="true"'));
    assert.equal(pressed.length, 1);
    assert.match(pressed[0], /aria-label="Reds, dark: 3 owned"/);
    assert.match(html, /aria-label="Neutrals, light: 0 owned, none yet"/);
  });
  it("shows none, few and covered by more than a color", () => {
    const tag = (label: string) => buttons(html).find((button) => button.includes(label)) ?? "";
    assert.match(tag("Neutrals, light: 0 owned, none yet"), /border-dashed/);
    assert.doesNotMatch(tag("Reds, dark: 3 owned"), /border-dashed/);
  });
});

describe("the name of a square", () => {
  it("holds the number shown on it, whatever its state (WCAG 2.5.3)", () => {
    const mixed = buildGapMap([
      ...Array.from({ length: 1200 }, (_, i) => polish(`r${i}`)),
      polish("b1", { vendorHex: "#1B2A4E" }),
    ]);
    const html = renderToStaticMarkup(createElement(SquareGrid, { map: mixed, selectedKey: null, onSelect: () => {} }));
    const squares = [...html.matchAll(/<button[^>]*aria-label="([^"]+)"[^>]*>([^<]*)</g)].map(([, name, shown]) => ({ name, shown }));
    assert.equal(squares.length, 40);
    for (const { name, shown } of squares) assert.ok(name.includes(`: ${shown} owned`), `"${shown}" in "${name}"`);
    assert.deepEqual(new Set(squares.map(({ shown }) => shown)), new Set(["1,200", "1", "0"]));
  });
});

describe("PolishRow", () => {
  const row = (item: Polish, estimated: boolean) =>
    renderToStaticMarkup(createElement(PolishRow, { polish: item, hex: "#4A0E0E", estimated, returnTo: "/polishes/gaps?cell=reds%3Adark" }));
  it("links to the polish with a way back to the square", () => {
    assert.match(row(polish("7"), false), /href="\/polishes\/detail\?id=7&amp;returnTo=%2Fpolishes%2Fgaps%3Fcell%3Dreds%253Adark"/);
  });
  it("says when the color is a guess and when the polish is already wished for", () => {
    assert.match(row(polish("7", { status: "wishlist" }), true), /Estimated color[\s\S]*Wishlist/);
    assert.doesNotMatch(row(polish("7"), false), /Estimated color|Wishlist/);
  });
});

describe("SuggestionList", () => {
  it("says what the user has and what the catalog has", () => {
    const cells = map.analysis.cells.filter((cell) => cell.hueFamily === "greens" && cell.lightnessBand === "light");
    const html = renderToStaticMarkup(
      createElement(SuggestionList, { cells, map, supply: { "greens:light": { available: 1184, measured: 900 } }, onSelect: () => {}, onNotForMe: () => {} })
    );
    assert.match(html, /Light greens/);
    assert.match(html.replace(/<!-- -->/g, ""), /None yet · 1,184 in the catalog/);
  });
});
