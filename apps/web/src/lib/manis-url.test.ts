import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { manisHref, parseManisView } from "./manis-url";

const TODAY = "2026-12-27";
const parse = (query: string) => parseManisView(new URLSearchParams(query), TODAY);

describe("the /manis address", () => {
  it("round-trips a view, and leaves out this month", () => {
    const view = { shade: "7", month: "2025-11", day: "2025-11-03" };
    assert.equal(manisHref(view, TODAY), "/manis?shade=7&month=2025-11&day=2025-11-03");
    assert.deepEqual(parse("shade=7&month=2025-11&day=2025-11-03"), view);
    assert.equal(manisHref({ shade: null, month: "2026-12", day: null }, TODAY), "/manis");
    assert.deepEqual(parse(""), { shade: null, month: "2026-12", day: null });
  });

  it("a day alone brings its month", () => {
    assert.deepEqual(parse("day=2026-10-05"), { shade: null, month: "2026-10", day: "2026-10-05" });
  });

  it("a day of the week that a month shares with the one before is kept", () => {
    assert.equal(parse("month=2026-12&day=2026-11-30").day, "2026-11-30");
  });

  it("falls back on anything impossible", () => {
    for (const query of ["month=2027-01", "month=2026-13", "month=1899-12", "month=x", "day=2026-12-28", "day=2026-02-30", "day=2026-99-99", "day=x"]) {
      assert.deepEqual(parse(query), { shade: null, month: "2026-12", day: null }, query);
    }
    assert.equal(parse("month=2026-10&day=2026-12-01").day, null, "a day the month does not show");
  });
});
