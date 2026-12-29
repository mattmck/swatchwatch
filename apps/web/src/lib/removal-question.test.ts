import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { answerRemovalsWith, askBeforeRemoval, removalText } from "./removal-question";

describe("removalText", () => {
  it("names what goes, the photo included, and says that the mani log stays", () => {
    assert.equal(removalText(["rating", "notes", "photo"]), "Your rating, notes and nail photo for it are deleted for good.");
    assert.equal(removalText(["photo", "worn"]), "Your nail photo for it is deleted for good. Your mani log keeps the times you wore it.");
    assert.equal(removalText(["notes"]), "Your notes for it are deleted for good.");
    assert.equal(removalText(["worn"]), "Your mani log keeps the times you wore it.");
  });
});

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
