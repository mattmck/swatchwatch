import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allUserFeatures } from "./types/feature-flags";
import { collectionReadyText, featureGateView, USER_FEATURES_UNKNOWN } from "./user-features";

describe("featureGateView", () => {
  const off = USER_FEATURES_UNKNOWN;

  it("opens a feature that is on, from the kept answer too", () => {
    const on = allUserFeatures(true);
    assert.equal(featureGateView({ ...off, features: on, known: true }, "looks"), "open");
    assert.equal(featureGateView({ features: on, known: true, answered: true, failed: false }, "looks"), "open");
  });

  it("says a feature is not available only once that is known", () => {
    assert.equal(featureGateView(off, "looks"), "loading");
    assert.equal(featureGateView({ ...off, known: true }, "looks"), "loading", "the kept answer is still being checked");
    assert.equal(featureGateView({ ...off, failed: true }, "looks"), "failed");
    assert.equal(featureGateView({ ...off, known: true, failed: true }, "looks"), "closed");
    assert.equal(featureGateView({ ...off, known: true, answered: true }, "looks"), "closed");
  });
});

describe("collectionReadyText", () => {
  it("names only the features that are on", () => {
    assert.equal(collectionReadyText({ stats: true, gapMap: true }), "Stats, the gap map and Pick for me now have enough to work with.");
    assert.equal(collectionReadyText({ stats: false, gapMap: true }), "The gap map and Pick for me now have enough to work with.");
    assert.equal(collectionReadyText({ stats: false, gapMap: false }), "Color search and Pick for me now have enough to work with.");
  });
});
