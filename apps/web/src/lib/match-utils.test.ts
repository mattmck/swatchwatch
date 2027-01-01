import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CONFIDENCE_META,
  matchErrorMessage,
  matchStatus,
  matchSummary,
  nameColors,
} from "../app/(app)/polishes/match/match-utils";

describe("match-utils", () => {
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
