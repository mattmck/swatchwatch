import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL_FINISHES } from "../constants/finishes";
import { buildFinishOptions, finishLabel } from "./finish-options";

const refTypes = [
  { name: "creme", displayName: "Creme" },
  { name: "holographic", displayName: "Holographic" },
  // Added via the admin UI only: not a built-in finish.
  { name: "chrome", displayName: "Chrome Mirror" },
];

it("finishLabel begins with a capital", () => assert.deepEqual(["holographic", ""].map(finishLabel), ["Holographic", ""]));

describe("buildFinishOptions", () => {
  it("includes finish types that are not built-in (admin-added)", () => {
    const options = buildFinishOptions(refTypes);
    assert.deepEqual(options.find((o) => o.value === "chrome"), { value: "chrome", label: "Chrome Mirror" });
    assert.equal(options.length, 3);
  });

  it("sorts options by label", () => {
    assert.deepEqual(
      buildFinishOptions(refTypes).map((o) => o.label),
      ["Chrome Mirror", "Creme", "Holographic"]
    );
  });

  it("falls back to the built-in finishes when reference data is empty or missing", () => {
    for (const empty of [[], null, undefined]) {
      const values = buildFinishOptions(empty).map((o) => o.value);
      assert.ok(values.includes("holographic"));
      assert.ok(values.includes("creme"));
      assert.ok(!values.includes("chrome"));
    }
  });

  it("keeps extra (saved) finishes that are missing from the reference list, without duplicates", () => {
    const options = buildFinishOptions(refTypes, ["velvet", "CHROME", "creme"]);
    assert.deepEqual(options.find((o) => o.value === "velvet"), { value: "velvet", label: "Velvet" });
    assert.equal(options.filter((o) => o.value.toLowerCase() === "chrome").length, 1);
    assert.equal(options.filter((o) => o.value === "creme").length, 1);
    assert.equal(options.length, 4);
  });

  it("takes the first of two spellings, and a label of its own for a row without one", () => {
    const options = buildFinishOptions([
      { name: "jelly", displayName: "Jelly" },
      { name: "aurora", displayName: "" },
      { name: "Jelly", displayName: "Duplicate" },
    ]);
    assert.deepEqual(options, [
      { value: "aurora", label: "Aurora" },
      { value: "jelly", label: "Jelly" },
    ]);
  });

  it("falls back to every built-in finish", () => {
    assert.equal(buildFinishOptions(null).length, CANONICAL_FINISHES.length);
  });
});
