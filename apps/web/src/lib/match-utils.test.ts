import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  colorName,
  CONFIDENCE_META,
  formatFraction,
  matchErrorMessage,
  matchPercent,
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
      "#A9D3F5": "Light blue",
      "#F5C518": "Yellow",
      "#E3BC9A": "Nude",
      "#7B4A2D": "Brown",
      "#141414": "Black",
      "#FFFFFF": "White",
    };
    for (const [hex, name] of Object.entries(names)) assert.equal(colorName(hex), name, hex);
    assert.equal(colorName(null), "Unknown color");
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
