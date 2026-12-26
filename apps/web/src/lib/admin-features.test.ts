import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AdminFeatureFlag } from "swatchwatch-shared";
import { featureStatusText } from "./admin-features";

describe("featureStatusText", () => {
  const text = (over: Partial<AdminFeatureFlag>) =>
    featureStatusText({
      name: "looks", enabled: true, audience: "everyone", users: [], forcedOn: false, updatedAt: null, updatedBy: null, ...over,
    });
  const person = { userId: 1, label: "a" };

  it("says who sees the feature", () => {
    assert.equal(text({}), "On for everyone.");
    assert.equal(text({ audience: "admins" }), "On for admins only.");
    assert.equal(text({ audience: "users", users: [person] }), "On for 1 person.");
    assert.equal(text({ audience: "users", users: [person, person] }), "On for 2 people.");
    assert.match(text({ audience: "users" }), /nobody sees it/);
  });

  it("off wins over the audience, and a server setting over both", () => {
    assert.equal(text({ enabled: false, audience: "admins" }), "Off for everyone.");
    assert.match(text({ enabled: false, forcedOn: true }), /^On for everyone: a server setting/);
  });
});
