import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { SharedBarcode } from "swatchwatch-shared";
import { coveragePercent, peopleText, printedCode, sharedSourceText } from "./admin-barcodes";

const shared = (o: Partial<SharedBarcode>): SharedBarcode => ({
  shade: null,
  source: "ingestion",
  sourceName: null,
  createdAt: "2026-12-01T12:00:00.000Z",
  retired: false,
  decidedAt: null,
  decidedBy: null,
  ...o,
});

describe("admin barcodes", () => {
  it("counts people in words", () => {
    assert.deepEqual([1, 2, 0].map(peopleText), ["1 person", "2 people", "0 people"]);
  });

  it("shows the 12 digits a US bottle prints", () => {
    assert.equal(printedCode("0036000291452"), "036000291452");
    assert.equal(printedCode("4006381333931"), null);
    assert.equal(printedCode("00000017"), null);
  });

  it("says where the answer comes from", () => {
    assert.equal(sharedSourceText(shared({ sourceName: "OPI" })), "From OPI, added on Dec 1, 2026.");
    assert.equal(sharedSourceText(shared({})), "From a store, added on Dec 1, 2026.");
    const decided = { decidedAt: "2026-12-27T12:00:00.000Z", decidedBy: "ada@example.com" };
    assert.equal(sharedSourceText(shared({ ...decided, source: "admin" })), "Corrected by ada@example.com on Dec 27, 2026.");
    assert.equal(sharedSourceText(shared({ ...decided, source: "learned" })), "Shared by ada@example.com on Dec 27, 2026, after people had learned it.");
    assert.equal(sharedSourceText(shared({ ...decided, retired: true })), "Retired by ada@example.com on Dec 27, 2026.");
  });

  it("never rounds an incomplete brand to all, or a started one to nothing", () => {
    const percent = (shadesWithCode: number, shadesWithoutCode: number) => coveragePercent({ shadesWithCode, shadesWithoutCode });
    assert.deepEqual([percent(0, 0), percent(0, 9), percent(1, 999), percent(1, 1), percent(999, 1), percent(9, 0)], [0, 0, 1, 50, 99, 100]);
  });
});
