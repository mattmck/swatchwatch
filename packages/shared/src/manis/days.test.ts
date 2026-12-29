import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { addDays, dayText, formatWornOn, isPastDay, localIsoDate } from "./days";

describe("calendar days", () => {
  it("today is the viewer's day, not the one in UTC", () => {
    assert.equal(localIsoDate(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
    assert.equal(localIsoDate(new Date(2026, 11, 31, 0, 0)), "2026-12-31");
  });

  it("days are added across months, years and leap days, and what is no date stays", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2028-03-01", -1), "2028-02-29");
    for (const bad of ["", "soon", "2026-1-1", "2026-13-01"]) assert.equal(addDays(bad, 1), bad);
  });

  it("a past day is a real one, today at the latest", () => {
    assert.equal(isPastDay("2026-10-18", "2026-10-18"), true);
    assert.equal(isPastDay("2026-10-19", "2026-10-18"), false);
    for (const bad of ["2026-02-30", "2026-1-1", "", "yesterday"]) assert.equal(isPastDay(bad, "2026-10-18"), false, bad);
  });

  it("dayText writes a day as that day anywhere, and a moment as the viewer's", () => {
    assert.equal(dayText("2026-12-24", "en-US"), "Dec 24, 2026");
    assert.equal(dayText("2026-12-24", "en-GB"), "24 Dec 2026");
    assert.equal(dayText("2026-12-24T12:00:00.000Z", "en-US"), "Dec 24, 2026");
  });

  it("formatWornOn says today and yesterday, and the year only of another one", () => {
    assert.equal(formatWornOn("2026-10-18", "2026-10-18"), "Today");
    assert.equal(formatWornOn("2026-10-17", "2026-10-18"), "Yesterday");
    assert.equal(formatWornOn("2025-12-31", "2026-01-01"), "Yesterday", "across the year");
    assert.equal(formatWornOn("2026-10-12", "2026-10-18", "en-US"), "Mon, Oct 12");
    assert.equal(formatWornOn("2025-10-12", "2026-10-18", "en-US"), "Sun, Oct 12, 2025");
    assert.equal(formatWornOn("soon", "2026-10-18"), "soon");
  });
});
