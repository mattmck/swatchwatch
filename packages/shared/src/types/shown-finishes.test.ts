import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { polishHasFinish, resolvePolishFinishes, resolveShownFinishes } from "./polish";

describe("resolveShownFinishes", () => {
  it("shows the polish's own finishes, never beside a guess", () => {
    assert.deepEqual(resolveShownFinishes({ finishes: ["creme"], detectedFinishes: ["shimmer"] }), { finishes: ["creme"], guessed: false });
    assert.deepEqual(resolveShownFinishes({ finish: "matte", finishes: [], detectedFinishes: ["shimmer"] }), { finishes: ["matte"], guessed: false });
  });

  it("falls back to what the AI read from the photo, marked as a guess", () => {
    assert.deepEqual(resolveShownFinishes({ finish: "", finishes: [], detectedFinishes: ["shimmer", " glitter ", "shimmer"] }), {
      finishes: ["shimmer", "glitter"],
      guessed: true,
    });
  });

  it("shows nothing, and no guess, when neither is there", () => {
    for (const detectedFinishes of [undefined, null, [], [" "]]) {
      assert.deepEqual(resolveShownFinishes({ finishes: [], detectedFinishes }), { finishes: [], guessed: false });
    }
  });

  it("keeps guesses out of the finishes a form edits and saves", () => {
    assert.deepEqual(resolvePolishFinishes({ finishes: [], detectedFinishes: ["shimmer"] } as { finishes: string[] }), []);
  });
});

describe("polishHasFinish", () => {
  it("finds a polish by the finish it shows, guessed or not", () => {
    assert.equal(polishHasFinish({ finishes: [], detectedFinishes: ["shimmer"] }, "Shimmer"), true);
    assert.equal(polishHasFinish({ finishes: ["creme"], detectedFinishes: ["shimmer"] }, "shimmer"), false);
  });
});
