import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { HARMONY_TYPES, NEAREST_COLORS_MAX, generateHarmonyPalette, type NearestColorMatch } from "swatchwatch-shared";
import {
  CLOSE_MATCH_MAX_DISTANCE,
  CLOSE_MATCH_MIN_PERCENT,
  availabilityLabel,
  closestMessage,
  colorAvailability,
  colorWords,
  colorsToCheck,
  matchPercent,
  nearestTarget,
  nearestTargetOf,
  snapToPolishes,
  type ColorMatchSources,
} from "./color-search-match";

/** The audit's example (#1040): for #C4113C the page said "No match" for this violet (the app calls it blue). */
const VIOLET = "#6A4AD6";
const ORIONS_BELT: NearestColorMatch = { shadeId: "3678", brand: "Starrily", name: "Orion's Belt", hex: "#5B3FD8", distance: 0.035 };
const RED = { id: "1", brand: "OPI", name: "Big Apple Red", colorHex: "#C4113C" };
const FAR: NearestColorMatch = { shadeId: "9", brand: "Essie", name: "Mint Candy Apple", hex: "#A8DCC8", distance: 0.31 };

const sources = (over: Partial<ColorMatchSources> = {}): ColorMatchSources => ({
  owned: [RED],
  ownedFailed: false,
  toBuy: new Map([[VIOLET, ORIONS_BELT]]),
  toBuyFailed: false,
  ...over,
});

describe("matchPercent", () => {
  it("never shows a polish outside the limit as inside it", () => {
    assert.equal(CLOSE_MATCH_MIN_PERCENT, 85);
    assert.equal(matchPercent(CLOSE_MATCH_MAX_DISTANCE), 85);
    assert.equal(matchPercent(CLOSE_MATCH_MAX_DISTANCE + 0.0001), 84);
    assert.equal(matchPercent(0), 100);
    assert.equal(matchPercent(1e-16), 100);
    assert.equal(matchPercent(0.9), 0);
  });
});

describe("a thermal is searched by both of its colors (#1070)", () => {
  const PLUM = "#4B1F47";
  const PINK = "#F4C2C2";
  const THERMAL = { id: "7", brand: "Mooncat", name: "Broken Promises", colorHex: PLUM, extraColors: [{ hex: PINK, role: "warm" as const }] };

  it("is as near as its nearer color, and says which state that is", () => {
    assert.deepEqual(nearestTargetOf(THERMAL, [VIOLET, PINK]), { hex: PINK, index: 1, distance: 0, role: "warm" });
    assert.deepEqual(nearestTargetOf(THERMAL, [PLUM]), { hex: PLUM, index: 0, distance: 0, role: null });
    assert.equal(nearestTargetOf({ colorHex: PLUM }, [PINK]).role, null);
  });

  it("counts as Have for either color, and a color moved to it is the one that matched", () => {
    const { status, match } = colorAvailability({ hex: "#F5C4C3" }, sources({ owned: [RED, THERMAL] }));
    assert.deepEqual([status, match?.shadeId, match?.hex, match?.role], ["have", "7", PINK, "warm"]);
    assert.deepEqual(snapToPolishes(["#F5C4C3"], null, "collection", sources({ owned: [THERMAL] })), [{ hex: PINK }]);
  });
});

describe("colorAvailability", () => {
  const of = (hex: string, over?: Partial<ColorMatchSources>) => colorAvailability({ hex }, sources(over));

  it("says Buy for a color the API found a close polish for", () => {
    assert.deepEqual(of(VIOLET), { status: "buy", match: ORIONS_BELT });
  });

  it("says Have for an owned one, without waiting for the API", () => {
    const { status, match } = of("#C4113C", { toBuy: new Map() });
    assert.equal(status, "have");
    assert.equal(match?.name, "Big Apple Red");
  });

  it("says there is no match only when the API's nearest is too far, and names the closest", () => {
    const { status, match } = of(VIOLET, { owned: [], toBuy: new Map([[VIOLET, FAR]]) });
    assert.equal(status, "none");
    assert.equal(match?.name, "Mint Candy Apple");
    // An owned polish nearer than anything to buy is the closest there is.
    assert.equal(of(VIOLET, { toBuy: new Map([[VIOLET, { ...FAR, distance: 0.9 }]]) }).match?.name, "Big Apple Red");
    assert.deepEqual(of(VIOLET, { owned: [], toBuy: new Map([[VIOLET, null]]) }), { status: "none", match: null });
  });

  it("does not say so while it does not know, or could not find out", () => {
    assert.equal(of(VIOLET, { toBuy: new Map() }).status, "checking");
    assert.equal(of(VIOLET, { toBuy: new Map(), toBuyFailed: true }).status, "unknown");
    assert.equal(of(VIOLET, { owned: null }).status, "checking");
    assert.equal(of(VIOLET, { owned: null, ownedFailed: true }).status, "unknown");
  });

  it("stays right when a polish is added or used up on this page", () => {
    const added = { id: "3678", brand: "Starrily", name: "Orion's Belt", colorHex: "#5B3FD8" };
    assert.equal(of(VIOLET, { owned: [added] }).status, "have");
    const toBuy = new Map([[VIOLET, FAR]]);
    assert.deepEqual(of(VIOLET, { owned: [], toBuy, noLongerOwned: [added] }).match?.shadeId, "3678");
    assert.equal(of(VIOLET, { owned: [], toBuy, noLongerOwned: [added] }).status, "buy");
  });
});

describe("snapToPolishes", () => {
  it("keeps any color as it is, and the source in every set", () => {
    assert.deepEqual(snapToPolishes([VIOLET.toLowerCase()], null, "any", sources()), [{ hex: VIOLET }]);
    assert.deepEqual(snapToPolishes([VIOLET], VIOLET, "collection", sources()), [{ hex: VIOLET }]);
  });

  it("moves to the user's own polishes, and is unknown until they are in", () => {
    assert.deepEqual(snapToPolishes([VIOLET], null, "collection", sources()), [{ hex: "#C4113C" }]);
    assert.equal(snapToPolishes([VIOLET], null, "collection", sources({ owned: null })), null);
    assert.deepEqual(snapToPolishes([VIOLET], null, "collection", sources({ owned: null, ownedFailed: true })), [{ hex: VIOLET }]);
    assert.deepEqual(snapToPolishes([VIOLET], null, "collection", sources({ owned: [] })), [{ hex: VIOLET }]);
  });

  it("moves to a guessed color only when the user has no measured one", () => {
    const guess = { ...RED, id: "2", colorHex: "#5B3FD8" };
    assert.deepEqual(snapToPolishes([VIOLET], null, "collection", sources(), [guess]), [{ hex: "#C4113C" }]);
    assert.deepEqual(snapToPolishes([VIOLET], null, "collection", sources({ owned: [] }), [guess]), [{ hex: "#5B3FD8" }]);
  });

  it("moves to the catalog's nearest, which is then one to buy", () => {
    const moved = snapToPolishes([VIOLET], null, "all", sources());
    assert.deepEqual(moved, [{ hex: "#5B3FD8", toBuy: { ...ORIONS_BELT, distance: 0 } }]);
    assert.equal(colorAvailability(moved![0], sources()).status, "buy");
    assert.equal(snapToPolishes([VIOLET], null, "all", sources({ toBuy: new Map() })), null);
    assert.deepEqual(snapToPolishes([VIOLET], null, "all", sources({ toBuy: new Map(), toBuyFailed: true })), [{ hex: VIOLET }]);
  });
});

describe("colorsToCheck", () => {
  const palettes = (seeds: string[]) =>
    seeds.flatMap((sourceHex) => HARMONY_TYPES.map(({ value }) => ({ sourceHex, slots: generateHarmonyPalette(sourceHex, value) })));
  const base = { sources: sources(), ownedGuesses: [], palette: [], harmony: [VIOLET] };

  it("asks for every color of every palette, none cut off (#1028)", () => {
    const seeds = ["#C4113C", "#6B0000", "#E3B23C", "#1E3A8A", "#18C280", "#6A0DAD", "#FF7F50", "#2F4F4F"];
    const asked = colorsToCheck({ ...base, set: "any", palette: seeds, palettes: palettes(seeds) });
    for (const { slots } of palettes(seeds)) for (const hex of slots) assert.ok(asked.includes(hex.toUpperCase()), hex);
    assert.ok(asked.length > 24);
    const most = colorsToCheck({ ...base, set: "all", palette: seeds, palettes: palettes(seeds), harmony: palettes(["#9FD3C7"]).flatMap((p) => p.slots) });
    assert.ok(most.length <= NEAREST_COLORS_MAX, `${most.length}`);
  });

  it("looks up the harmony for The catalog only", () => {
    assert.deepEqual(colorsToCheck({ ...base, set: "any", palettes: [] }), []);
    assert.deepEqual(colorsToCheck({ ...base, set: "all", palettes: [] }), [VIOLET]);
  });

  it("asks only for what the user's own polishes do not answer", () => {
    const input = { ...base, set: "collection" as const, palettes: [{ sourceHex: VIOLET, slots: [VIOLET, "#18C280"] }] };
    assert.deepEqual(colorsToCheck(input), [VIOLET]);
    assert.deepEqual(colorsToCheck({ ...input, sources: sources({ owned: null }) }), []);
  });
});

describe("words", () => {
  it("names a color before its code", () => {
    assert.equal(colorWords("#c4113c"), "red (#C4113C)");
  });

  it("tells what is true of a palette color", () => {
    assert.equal(
      availabilityLabel(VIOLET, { status: "buy", match: ORIONS_BELT }, false),
      "blue (#6A4AD6): Buy, for example Orion's Belt by Starrily",
    );
    assert.equal(
      availabilityLabel(VIOLET, { status: "none", match: FAR }, true),
      "blue (#6A4AD6): No match, nothing is 85% or better with your filters. Closest: Mint Candy Apple by Essie, 38%",
    );
    assert.match(availabilityLabel(VIOLET, { status: "checking", match: null }, false), /: Checking…$/);
    assert.match(availabilityLabel(VIOLET, { status: "unknown", match: null }, false), /: Couldn’t check$/);
  });

  it("says when the closest polish is not close, how far the limit is, and which it is", () => {
    const row = { brand: "Essie", name: "Mint Candy Apple", distance: 0.31, estimated: false };
    assert.equal(
      closestMessage(row, [VIOLET], "all"),
      "Nothing here is an 85% match or better for this blue. Closest: Mint Candy Apple by Essie, 38%.",
    );
    assert.match(closestMessage(row, [VIOLET, "#C4113C"], "collection")!, /^Nothing in your collection is .* for any of these colors\./);
    assert.equal(closestMessage({ ...row, distance: 0.07 }, [VIOLET], "all"), null);
    assert.match(closestMessage({ ...row, distance: 0.01, estimated: true }, [VIOLET], "all")!, /only guessed/);
    assert.equal(closestMessage(undefined, [VIOLET], "all"), null);
  });

  it("finds the color of the list a polish is nearest to", () => {
    assert.deepEqual(nearestTarget("#C4113C", [VIOLET, "#C4113C"]), { hex: "#C4113C", index: 1, distance: 0 });
  });
});
