import { it } from "node:test";
import assert from "node:assert/strict";
import { isKeyboardOpen } from "./use-keyboard-open";

it("tells an on-screen keyboard from a browser toolbar and from zooming in", () => {
  assert.equal(isKeyboardOpen({ height: 812, scale: 1 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 712, scale: 1 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 476, scale: 1 }, 812), true);
  assert.equal(isKeyboardOpen({ height: 406, scale: 2 }, 812), false);
  assert.equal(isKeyboardOpen({ height: 238, scale: 2 }, 812), true);
});
