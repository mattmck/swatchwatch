import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatTrendDay, formatTrendWindow } from "./admin-trends";

describe("trend dates in the admin list", () => {
  it("are the written days, whatever the time zone", () => {
    assert.equal(formatTrendDay("2026-12-27"), "Dec 27, 2026");
    assert.equal(formatTrendWindow({ from: { month: 12, day: 1 }, to: { month: 2, day: 29 } }), "Dec 1 to Feb 29");
  });
});
