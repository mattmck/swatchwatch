import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PolishDupe } from "swatchwatch-shared";
import { dupesTitle, similarText, splitDupes } from "./dupes";

const dupe = (shadeId: string, grade: PolishDupe["grade"]) => ({ shadeId, grade }) as PolishDupe;

describe("what is said about dupes", () => {
  it("counts all of them, although the answer lists only the best", () => {
    const { stopping, stoppingCount, similarCount } = splitDupes({ dupes: [dupe("1", "high"), dupe("2", "medium")], dupeCount: 9, highCount: 4 });
    assert.deepEqual([stopping.map((d) => d.shadeId), stoppingCount, similarCount], [["1"], 4, 5]);
    assert.deepEqual(splitDupes(null), { stopping: [], stoppingCount: 0, similarCount: 0 });
  });

  it("calls only a close one a dupe", () => {
    assert.equal(dupesTitle({ dupeCount: 3, highCount: 0 }), "Similar to 3 you own");
    assert.equal(dupesTitle({ dupeCount: 1, highCount: 1 }), "You own 1 close dupe");
    assert.equal(dupesTitle({ dupeCount: 3, highCount: 2 }), "You own 2 close dupes and 1 similar color");
    assert.equal(dupesTitle({ dupeCount: 0, highCount: 0 }), null);
    assert.equal(similarText(0), null);
  });
});
