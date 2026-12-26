import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { bringIntoView, startsOutOfView } from "./bring-into-view";

describe("startsOutOfView", () => {
  it("is true above the window, below it, and with only a sliver showing", () => {
    assert.equal(startsOutOfView(-4400, 800), true);
    assert.equal(startsOutOfView(5900, 812), true);
    assert.equal(startsOutOfView(780, 800), true);
  });

  it("is false when the start of the details can be read", () => {
    assert.equal(startsOutOfView(0, 800), false);
    assert.equal(startsOutOfView(400, 800), false);
  });
});

describe("bringIntoView", () => {
  const scope = globalThis as { window?: unknown };
  const originalWindow = scope.window;
  beforeEach(() => {
    scope.window = { innerHeight: 800 };
  });
  afterEach(() => {
    scope.window = originalWindow;
  });

  const scrollsAt = (top: number): number => {
    let scrolls = 0;
    bringIntoView({
      getBoundingClientRect: () => ({ top }),
      scrollIntoView: () => {
        scrolls += 1;
      },
    } as unknown as HTMLElement);
    return scrolls;
  };

  it("scrolls only to details that are out of view", () => {
    assert.equal(scrollsAt(-764), 1);
    assert.equal(scrollsAt(4420), 1);
    assert.equal(scrollsAt(300), 0);
  });

  it("ignores the null React passes when the panel closes", () => {
    assert.doesNotThrow(() => bringIntoView(null));
  });
});
