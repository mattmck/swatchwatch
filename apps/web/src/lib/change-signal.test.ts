import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createChangeSignal } from "./change-signal";

describe("createChangeSignal", () => {
  it("tells everyone but the page that made the change, until they stop listening", () => {
    const { on, notify } = createChangeSignal<number>();
    const heard: string[] = [];
    const list = {};
    const stop = on((n) => heard.push(`list ${n}`), list);
    on((n) => heard.push(`toast ${n}`));
    notify(1);
    notify(2, list);
    stop();
    notify(3);
    assert.deepEqual(heard, ["list 1", "toast 1", "toast 2", "toast 3"]);
  });
});
