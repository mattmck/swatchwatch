import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishDupe } from "../types/dupes";
import { dupeCalloutText, similarText, splitDupes } from "./dupe-words";

const dupe = (fields: Partial<PolishDupe>) => ({ grade: "high", ...fields }) as PolishDupe;

describe("what is said about dupes", () => {
  it("dupeCalloutText pluralizes and says apart what is a dupe and what is only similar", () => {
    assert.equal(dupeCalloutText({ dupeCount: 2, highCount: 2 }), "You own 2 close dupes");
    assert.equal(dupeCalloutText({ dupeCount: 1, highCount: 1 }), "You own 1 close dupe");
    assert.equal(dupeCalloutText({ dupeCount: 1, highCount: 0 }), "Similar to 1 you own");
    assert.equal(dupeCalloutText({ dupeCount: 3, highCount: 1 }), "You own 1 close dupe and 2 similar colors");
    assert.equal(dupeCalloutText({ dupeCount: 3, highCount: 2 }), "You own 2 close dupes and 1 similar color");
    assert.equal(dupeCalloutText({ dupeCount: 0, highCount: 0 }), null);
    assert.equal(dupeCalloutText(null), null);
    assert.equal(similarText(0), null);
  });

  it("splitDupes keeps what stops an add apart, and counts what the answer did not list", () => {
    const close = dupe({ shadeId: "1" });
    const similar = dupe({ shadeId: "2", grade: "medium" });
    assert.deepEqual(splitDupes({ dupes: [close, similar], dupeCount: 9, highCount: 1 }), {
      stopping: [close],
      stoppingCount: 1,
      similar: [similar],
      similarCount: 8,
    });
    assert.deepEqual(splitDupes(null), { stopping: [], stoppingCount: 0, similar: [], similarCount: 0 });
  });
});
