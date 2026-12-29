import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { answerRemovalsWith, askBeforeRemoval } from "./removal-question";

describe("askBeforeRemoval", () => {
  it("is no where nobody can be asked", async () => {
    const polish = { brand: "OPI", name: "Red" };
    assert.equal(await askBeforeRemoval(polish, ["notes"]), false);
    const stop = answerRemovalsWith(async () => true);
    assert.equal(await askBeforeRemoval(polish, ["notes"]), true);
    stop();
    assert.equal(await askBeforeRemoval(polish, ["notes"]), false);
  });
});
