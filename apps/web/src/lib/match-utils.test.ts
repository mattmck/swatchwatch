import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colorName,
  CONFIDENCE_META,
  formatFraction,
  matchErrorMessage,
  matchPercent,
  matchStatus,
  matchSummary,
  nameColors,
} from "../app/(app)/polishes/match/match-utils";

describe("match-utils", () => {
  it("matchPercent maps distance 0 → 100 and clamps at 0", () => {
    assert.equal(matchPercent(0), 100);
    assert.equal(matchPercent(0.05), 90);
    assert.equal(matchPercent(0.5), 0);
    assert.equal(matchPercent(2), 0);
  });

  it("formatFraction renders whole percents with a <1% floor", () => {
    assert.equal(formatFraction(0.456), "46%");
    assert.equal(formatFraction(0.004), "<1%");
  });

  it("names colors in words, never by hex", () => {
    const names: Record<string, string> = {
      "#C8102E": "Red",
      "#670102": "Dark red",
      "#1B2A4E": "Dark blue",
      "#A9D3F5": "Pale blue",
      "#F5C518": "Yellow",
      "#E3BC9A": "Nude",
      "#7B4A2D": "Brown",
      "#141414": "Black",
      "#FFFFFF": "White",
    };
    for (const [hex, name] of Object.entries(names)) assert.equal(colorName(hex), name, hex);
    assert.equal(colorName(null), "Unknown color");
  });

  it("calls a clear orange-red coral, and leaves red and orange alone (#1016)", () => {
    for (const hex of ["#E8664D", "#E7674E", "#EC5B45", "#FF7F61"]) assert.equal(colorName(hex), "Coral", hex);
    for (const hex of ["#C8102E", "#E34234", "#D9534F", "#CD5C5C", "#FF4500"]) assert.equal(colorName(hex), "Red", hex);
    assert.equal(colorName("#F28500"), "Light orange");
  });

  it("says under the photo how many matches there are to see", () => {
    const matches = (...grades: ("high" | "medium" | "low")[]) => grades.map((confidence) => ({ confidence }));
    assert.equal(matchSummary(matches("high", "medium", "low")), "See 2 close and similar matches");
    assert.equal(matchSummary(matches("medium")), "See 1 similar match");
    assert.equal(matchSummary(matches("low", "low")), "No close matches. See the nearest");
    assert.equal(matchSummary(matches("high", "high")), "See 2 close matches");
    assert.equal(matchSummary([]), "Nothing to show yet. See why");
    // The status a screen reader hears has the same numbers, in the same words.
    const found = matches("high", "medium", "medium", "low");
    assert.equal(matchSummary(found), "See 3 close and similar matches");
    assert.equal(matchStatus(found), "4 matches: 1 close, 2 similar, 1 loose.");
    assert.equal(matchStatus([]), "No matches.");
  });

  it("gives every color of a photo its own name", () => {
    const names = nameColors(["#C8102E", "#670102", "#c70217"]);
    assert.deepEqual([...names], [["#C8102E", "Red"], ["#670102", "Dark red"], ["#C70217", "Red 2"]]);
  });

  it("describes grades without claiming ownership (all three scopes use them)", () => {
    for (const meta of Object.values(CONFIDENCE_META)) assert.doesNotMatch(meta.description, /own/i);
  });

  it("explains a failed match in plain words, not the server's", () => {
    const failed = (status: number) => Object.assign(new Error("Failed to match polishes"), { status });
    assert.match(matchErrorMessage(failed(500), false), /Try again in a moment/);
    assert.match(matchErrorMessage(failed(400), false), /Choose another one/);
    assert.match(matchErrorMessage(failed(413), false), /Choose another one/);
    assert.match(matchErrorMessage(failed(401), false), /signed out/);
    assert.match(matchErrorMessage(new TypeError("Failed to fetch"), false), /can't be reached/);
    assert.match(matchErrorMessage(new TypeError("Failed to fetch"), true), /offline/);
    for (const status of [400, 401, 413, 500]) assert.doesNotMatch(matchErrorMessage(failed(status), false), /Failed to/);
  });
});
