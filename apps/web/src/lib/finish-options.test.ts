import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { knownFinishNames, resolveFinishLabel } from "./finish-options";

const refTypes = [
  { name: "creme", displayName: "Creme" },
  { name: "holographic", displayName: "Holographic" },
  // Added via the admin UI only: not a built-in finish.
  { name: "chrome", displayName: "Chrome Mirror" },
];

describe("knownFinishNames / resolveFinishLabel", () => {
  it("derives known finish names from reference rows", () => {
    assert.deepEqual(knownFinishNames(refTypes).sort(), ["chrome", "creme", "holographic"]);
  });

  it("prefers the reference displayName and falls back to a capitalized name", () => {
    assert.equal(resolveFinishLabel("chrome", refTypes), "Chrome Mirror");
    assert.equal(resolveFinishLabel("CHROME", refTypes), "Chrome Mirror");
    assert.equal(resolveFinishLabel("velvet", refTypes), "Velvet");
    assert.equal(resolveFinishLabel("holo"), "Holo");
    assert.equal(resolveFinishLabel("  "), "");
  });
});
