import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ColorMatchGroup, ExtractedColor, MatchConfidence, PolishMatch } from "swatchwatch-shared";
import {
  activePaletteColors,
  confidenceCounts,
  DEFAULT_PALETTE_SELECTION,
  matchEmptyReason,
  findPolishInResponse,
  rankFlatMatches,
  replacePolishInResponse,
  shareResponsePolishes,
  togglePaletteColor,
} from "./photo-match";

function match(id: string, matchedColor: string, distance: number, confidence: MatchConfidence = "high", name = `Shade ${id}`): PolishMatch {
  return {
    polish: {
      id,
      shadeId: id,
      userId: "1",
      brand: "Brand",
      name,
      color: "",
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    },
    matchedColor,
    distance,
    confidence,
  };
}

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

describe("photo-match: ranking", () => {
  const groups: ColorMatchGroup[] = [
    { hex: WHITE, matches: [match("w", WHITE, 0.01)] },
    { hex: RED, matches: [match("a", RED, 0.03), match("b", RED, 0.07, "medium"), match("c", RED, 0.2, "low")] },
    { hex: SKIN, matches: [match("s", SKIN, 0.02)] },
    // "b" is closer to blue than to red; "x" only appears for blue.
    { hex: BLUE, matches: [match("x", BLUE, 0.01), match("b", BLUE, 0.04)] },
  ];

  it("flat list keeps each polish's closest active color and sorts by grade, then photo share, then distance", () => {
    const active = activePaletteColors(palette, DEFAULT_PALETTE_SELECTION);
    const flat = rankFlatMatches(groups, active, 10);
    // High: a (red, 30% of photo) before x (blue, 10%) and b (blue, closer than its red match);
    // the red share wins over x's smaller distance.
    assert.deepEqual(
      flat.map((m) => `${m.polish.id}:${m.matchedColor}`),
      [`a:${RED}`, `x:${BLUE}`, `b:${BLUE}`, `c:${RED}`]
    );
    assert.equal(flat.find((m) => m.polish.id === "b")?.distance, 0.04);
  });

  it("drops a color's polishes when its chip is dropped, and respects the limit", () => {
    const selection = togglePaletteColor(BLUE, palette, DEFAULT_PALETTE_SELECTION);
    const flat = rankFlatMatches(groups, activePaletteColors(palette, selection), 2);
    assert.deepEqual(flat.map((m) => m.polish.id), ["a", "b"]);
    assert.equal(flat[1].matchedColor, RED);
  });

  it("counts confidence grades", () => {
    assert.deepEqual(confidenceCounts(groups[1].matches), { high: 1, medium: 1, low: 1 });
  });
});

describe("photo-match: empty state reason", () => {
  const base = { paletteSize: 3, candidateCount: 5, activeColorCount: 2, matches: [match("a", RED, 0.01)] };

  it("explains each empty case in priority order", () => {
    assert.equal(matchEmptyReason({ ...base, paletteSize: 0 }), "no-colors");
    assert.equal(matchEmptyReason({ ...base, candidateCount: 0 }), "no-candidates");
    assert.equal(matchEmptyReason({ ...base, activeColorCount: 0 }), "no-active-colors");
    assert.equal(matchEmptyReason({ ...base, matches: [match("a", RED, 0.3, "low")] }), "only-loose");
    assert.equal(matchEmptyReason(base), null);
  });
});

describe("photo-match: response updates", () => {
  function response() {
    return shareResponsePolishes({
      extractedColors: [{ hex: RED, fraction: 1, kind: "color" }],
      matches: [match("a", RED, 0.01), match("b", RED, 0.02)],
      colorMatches: [{ hex: RED, matches: [match("a", RED, 0.01)] }],
      candidateCount: 2,
      scope: "catalog",
    });
  }

  it("shares one polish object per id across lists", () => {
    const shared = response();
    assert.equal(shared.matches[0].polish, shared.colorMatches[0].matches[0].polish);
  });

  it("replaces a polish everywhere, and only while it is still the expected object", () => {
    const shared = response();
    const original = findPolishInResponse(shared, "a");
    assert.ok(original);
    const optimistic = { ...original, status: "wishlist" as const };
    const next = replacePolishInResponse(shared, "a", optimistic, original);
    assert.equal(next.matches[0].polish.status, "wishlist");
    assert.equal(next.colorMatches[0].matches[0].polish, optimistic);
    // A stale settle (expected = the old object) leaves the newer row alone.
    assert.equal(replacePolishInResponse(next, "a", original, original), next);
    assert.equal(findPolishInResponse(next, "zzz"), null);
  });
});

describe("photo-match: colors guessed from a name", () => {
  it("rank after every measured color, however close they look", () => {
    const guessed = match("guess", RED, 0, "low");
    guessed.polish.nameHex = RED;
    const measured = match("measured", BLUE, 0.4, "low");
    measured.polish.vendorHex = "#808080";
    const groups: ColorMatchGroup[] = [
      { hex: RED, matches: [guessed] },
      { hex: BLUE, matches: [measured] },
    ] as ColorMatchGroup[];
    const flat = rankFlatMatches(groups, activePaletteColors(palette, DEFAULT_PALETTE_SELECTION), 10);
    assert.deepEqual(flat.map((row) => row.polish.id), ["measured", "guess"]);
  });
});
