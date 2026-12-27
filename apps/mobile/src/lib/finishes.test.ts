import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { finishLine } from "./finishes";

describe("finishLine", () => {
  it("joins the polish's own finishes", () => {
    assert.equal(finishLine({ finishes: ["shimmer", "glitter"], detectedFinishes: null }), "Shimmer · Glitter");
  });

  it("says first when they are guessed from the photo, so a cut-off line still does", () => {
    assert.equal(finishLine({ finishes: [], detectedFinishes: ["shimmer", "glitter"] }), "Guessed: Shimmer · Glitter");
  });

  it("is null without any", () => {
    assert.equal(finishLine({ finishes: [] }), null);
  });
});
