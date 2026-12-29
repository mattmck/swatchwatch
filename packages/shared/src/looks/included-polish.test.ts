import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "../types/polish";
import { includedPolish, includedPolishId, unansweredPolish } from "./included-polish";

const polish = { id: "7", name: "Coral" } as Polish;
const NONE = new Map<string, Polish>();

describe("includedPolish", () => {
  it("is the user's own row when they own it, and asks for nothing", () => {
    const mine = { ...polish, status: "owned" } as Polish;
    assert.deepEqual(includedPolish("7", new Map([["7", mine]]), { id: "7", attempt: 0, polish }, 0), { view: { status: "ready", polish: mine }, asks: false });
  });

  it("waits for the collection before it asks", () => {
    assert.deepEqual(includedPolish("7", null, null, 0), { view: { status: "loading", polish: null }, asks: false });
    assert.deepEqual(includedPolish("7", NONE, null, 0), { view: { status: "loading", polish: null }, asks: true });
  });

  it("tells a polish that is gone from one that could not be asked for, which the next try asks for again", () => {
    assert.deepEqual(includedPolish("7", NONE, { id: "7", attempt: 0, polish: "gone" }, 0), { view: { status: "gone", polish: null }, asks: false });
    const failed = { id: "7", attempt: 0, polish: null };
    assert.deepEqual(includedPolish("7", NONE, failed, 0).view.status, "error");
    assert.deepEqual(includedPolish("7", NONE, failed, 1), { view: { status: "loading", polish: null }, asks: true });
    assert.equal(unansweredPolish({ status: 404 }), "gone");
    for (const error of [{ status: 500 }, new TypeError("Failed to fetch"), undefined]) assert.equal(unansweredPolish(error), null);
  });

  it("never shows the answer about another polish", () => {
    assert.equal(includedPolish("8", NONE, { id: "7", attempt: 0, polish }, 0).view.status, "loading");
    assert.deepEqual(includedPolish(null, NONE, { id: "7", attempt: 0, polish }, 0), { view: { status: "none", polish: null }, asks: false });
  });
});

it("includedPolishId takes a polish id only", () => {
  assert.deepEqual(["7", "123456789012345678"].map(includedPolishId), ["7", "123456789012345678"]);
  for (const bad of ["0", "07", "-1", "7a", "", "1234567890123456789", null, undefined]) assert.equal(includedPolishId(bad), null);
});
