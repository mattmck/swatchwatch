import { it } from "node:test";
import assert from "node:assert/strict";
import { isKeyboardOpen, subscribeToKeyboard } from "./use-keyboard-open";

it("tells an on-screen keyboard from a browser toolbar and from zooming in", () => {
  assert.equal(isKeyboardOpen({ height: 812, scale: 1 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 712, scale: 1 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 476, scale: 1 }, 812), true);
  assert.equal(isKeyboardOpen({ height: 406, scale: 2 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 238, scale: 2 }, 812), true);
});

it("looks again after a turn of the phone, whichever height changes last", () => {
  const visualViewport = Object.assign(new EventTarget(), { height: 812, scale: 1 });
  const page = Object.assign(new EventTarget(), { visualViewport, innerHeight: 812 });
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, value: page });
  try {
    let open = false;
    const stop = subscribeToKeyboard(() => (open = isKeyboardOpen(page.visualViewport, page.innerHeight)));
    // The visual viewport is turned first: for a moment it looks like a keyboard.
    visualViewport.height = 375;
    visualViewport.dispatchEvent(new Event("resize"));
    assert.equal(open, true);
    page.innerHeight = 375;
    page.dispatchEvent(new Event("resize"));
    assert.equal(open, false);

    open = true;
    page.dispatchEvent(new Event("orientationchange"));
    assert.equal(open, false);
    stop();
    open = true;
    for (const event of ["resize", "orientationchange"]) page.dispatchEvent(new Event(event));
    visualViewport.dispatchEvent(new Event("resize"));
    assert.equal(open, true);
  } finally {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
