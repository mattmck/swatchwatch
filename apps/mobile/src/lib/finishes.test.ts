import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { finishLine } from "./finishes";

describe("finishLine", () => {
  it("joins the polish's own finishes", () => {
    assert.equal(finishLine({ finishes: ["shimmer", "glitter"], detectedFinishes: null }), "Shimmer · Glitter");
  });

  it("says when they are guessed from the photo", () => {
    assert.equal(finishLine({ finishes: [], detectedFinishes: ["shimmer", "glitter"] }), "Shimmer · Glitter (guessed)");
  });

  it("is null without any", () => {
    assert.equal(finishLine({ finishes: [] }), null);
  });
});
