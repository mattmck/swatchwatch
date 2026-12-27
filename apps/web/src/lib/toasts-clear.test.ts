import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { toastsTopClearOf } from "./toasts-clear";

describe("toastsTopClearOf", () => {
  it("puts the toasts under a bar that is in their place, or would be with a second toast", () => {
    assert.equal(toastsTopClearOf({ top: 20, bottom: 126 }, 667), 140);
    assert.equal(toastsTopClearOf({ top: 210, bottom: 316 }, 667), 330);
    assert.equal(toastsTopClearOf({ top: 20, bottom: 126 }, 375), 140);
  });
  it("leaves them where they are when the bar is scrolled away or further down", () => {
    assert.equal(toastsTopClearOf({ top: -90, bottom: 10 }, 667), null);
    assert.equal(toastsTopClearOf({ top: 250, bottom: 350 }, 667), null);
  });
  it("leaves them above the bar when only there is room", () => {
    assert.equal(toastsTopClearOf({ top: 190, bottom: 296 }, 375), null);
  });
});
