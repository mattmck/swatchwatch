import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ExtractedColor, Polish, PolishMatch } from "swatchwatch-shared";
import {
  activeColorGroups,
  comparedText,
  replaceMatchedPolish,
} from "./photo-match";

const red: ExtractedColor = { hex: "#c01030", fraction: 0.5, kind: "color" };
const white: ExtractedColor = { hex: "#fafafa", fraction: 0.4, kind: "light" };

function polish(id: string, status: Polish["status"] = null): Polish {
  return { id, brand: "B", name: `N${id}`, status } as Polish;
}

function match(id: string, hex: string, distance = 0.05): PolishMatch {
  return { polish: polish(id), matchedColor: hex, distance, confidence: "high" };
}

describe("activeColorGroups", () => {
  it("keeps palette order for the active colors", () => {
    const groups = activeColorGroups(
      {
        matches: [],
        colorMatches: [
          { hex: "#FAFAFA", matches: [match("2", "#fafafa")] },
          { hex: "#C01030", matches: [match("1", "#c01030")] },
        ],
      },
      [red, white],
    );
    assert.deepEqual(groups.map((g) => g.hex), ["#C01030", "#FAFAFA"]);
  });

  it("groups the flat list when colorMatches is missing", () => {
    const groups = activeColorGroups({ matches: [match("1", "#C01030"), match("2", "#fafafa")] }, [red]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0].matches.map((m) => m.polish.id), ["1"]);
  });
});

describe("formatting and updates", () => {
  it("replaces a polish in every group after a status change", () => {
    const groups = [
      { hex: "#C01030", matches: [match("1", "#C01030"), match("2", "#C01030")] },
      { hex: "#FAFAFA", matches: [match("1", "#FAFAFA")] },
    ];
    const next = replaceMatchedPolish(groups, polish("1", "wishlist"));
    assert.equal(next[0].matches[0].polish.status, "wishlist");
    assert.equal(next[0].matches[1].polish.status, null);
    assert.equal(next[1].matches[0].polish.status, "wishlist");
  });
});

describe("words on the match screen", () => {
  it("says what the photo was compared with, in the right number", () => {
    assert.equal(comparedText(40, "owned"), "Compared with 40 polishes in your collection.");
    assert.equal(comparedText(1, "wishlist"), "Compared with 1 polish on your wishlist.");
    assert.equal(comparedText(6394, "catalog"), "Compared with 6,394 polishes in the catalog.");
  });
});
