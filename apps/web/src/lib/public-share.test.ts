import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { publicShareView, type PublicShareResult } from "./public-share";

const failed = (status?: number, code?: string) => {
  const view = publicShareView("look", "token", { ok: false, status, code });
  assert.equal(view.kind, "unavailable");
  return view.kind === "unavailable" ? view : assert.fail();
};

describe("publicShareView", () => {
  it("is loading, then ready", () => {
    assert.deepEqual(publicShareView("look", "token", undefined), { kind: "loading" });
    assert.deepEqual(publicShareView("look", "token", { ok: true, data: 1 } satisfies PublicShareResult<number>), { kind: "ready", data: 1 });
  });

  it("offers Try again only when that can help", () => {
    assert.equal(failed(500).canRetry, true);
    assert.equal(failed(undefined).canRetry, true, "offline or timed out");
    assert.equal(failed(429).canRetry, true);
    assert.match(failed(429).message, /Try again in a minute/);
    assert.equal(failed(404).canRetry, false);
    assert.equal(failed(410).canRetry, false);
  });

  it("tells a link that was turned off from one that opens nothing and from a feature that is off", () => {
    assert.equal(failed(410).title, "No longer shared");
    assert.match(failed(404).message, /doesn't open a look/);
    assert.match(failed(404, "feature_disabled").message, /can't be opened right now/);
    assert.deepEqual(publicShareView("look", null, undefined), failed(404), "a missing or cut-off token");
    const wishlist = publicShareView("wishlist", "token", { ok: false, status: 404 });
    assert.match(wishlist.kind === "unavailable" ? wishlist.message : "", /doesn't open a wishlist/);
  });
});
