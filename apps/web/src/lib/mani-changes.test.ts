import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { notifyManisChanged, onManisChanged } from "./mani-changes";

describe("mani changes", () => {
  it("tells every listener until it stops listening", () => {
    const heard: string[] = [];
    const stopA = onManisChanged(() => heard.push("a"));
    const stopB = onManisChanged(() => heard.push("b"));
    notifyManisChanged();
    stopA();
    notifyManisChanged();
    stopB();
    notifyManisChanged();
    assert.deepEqual(heard, ["a", "b", "b"]);
  });
});
