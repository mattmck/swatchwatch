import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import {
  addEntry,
  buildManiRequest,
  closeManiQuestion,
  cycleRole,
  defaultRoleFor,
  entryFromPolish,
  formatWornOn,
  isManiDraftChanged,
  isValidWornOn,
  maniUndoneText,
  maniLoggedText,
  removeEntry,
  shiftDate,
  type ManiDraft,
  type ManiEntry,
  validateManiForm,
  wearLine,
  withWearStat,
} from "./mani";

const entry = (shadeId: string, role: ManiEntry["role"] = "color"): ManiEntry => ({ shadeId, role, brand: "B", name: `P${shadeId}` });

describe("entries", () => {
  it("adds, dedupes the same polish+role and removes", () => {
    let entries = addEntry([], entry("1"));
    entries = addEntry(entries, entry("1"));
    assert.equal(entries.length, 1);
    entries = addEntry(entries, entry("1", "topper"));
    assert.equal(entries.length, 2);
    assert.deepEqual(removeEntry(entries, 0).map((e) => e.role), ["topper"]);
  });

  it("caps at 20 polishes", () => {
    let entries: ManiEntry[] = [];
    for (let i = 0; i < 25; i += 1) entries = addEntry(entries, entry(String(i)));
    assert.equal(entries.length, 20);
  });

  it("cycles roles in order and skips a duplicate of the same polish", () => {
    let entries = [entry("1", "base")];
    entries = cycleRole(entries, 0);
    assert.equal(entries[0].role, "color");
    const two = [entry("1", "color"), entry("1", "accent")];
    assert.equal(cycleRole(two, 0)[0].role, "topper");
  });

  it("toppers default to the topper role", () => {
    assert.equal(defaultRoleFor({ finishes: ["glitter", "Topper"] }), "topper");
    assert.equal(entryFromPolish({ id: "9", brand: "B", name: "N", vendorHex: "#ff0000", finishes: ["creme"] } as Polish).role, "color");
  });
});

describe("dates", () => {
  it("validates real dates not in the future", () => {
    assert.equal(isValidWornOn("2026-10-18", "2026-10-18"), true);
    assert.equal(isValidWornOn("2026-10-19", "2026-10-18"), false);
    assert.equal(isValidWornOn("2026-02-30", "2026-10-18"), false);
    assert.equal(isValidWornOn("10/18/2026", "2026-10-18"), false);
  });

  it("shifts across month and year boundaries", () => {
    assert.equal(shiftDate("2026-03-01", -1), "2026-02-28");
    assert.equal(shiftDate("2026-12-31", 1), "2027-01-01");
    assert.equal(shiftDate("nope", 1), "nope");
  });

  it("formats today, yesterday and older days", () => {
    assert.equal(formatWornOn("2026-10-18", "2026-10-18"), "Today");
    assert.equal(formatWornOn("2026-10-17", "2026-10-18"), "Yesterday");
    assert.equal(formatWornOn("2026-10-10", "2026-10-18"), "Sat, Oct 10");
  });
});

describe("request", () => {
  it("validates and builds the create body", () => {
    const entries = [entry("1"), entry("2", "topper")];
    assert.equal(validateManiForm({ entries: [], wornOn: "2026-10-18", notes: "" }, "2026-10-18"), "Add at least one polish.");
    assert.ok(validateManiForm({ entries, wornOn: "2027-01-01", notes: "" }, "2026-10-18"));
    assert.equal(validateManiForm({ entries, wornOn: "2026-10-18", notes: "" }, "2026-10-18"), null);
    assert.deepEqual(buildManiRequest({ entries, wornOn: "2026-10-18", notes: "  gel  " }), {
      wornOn: "2026-10-18",
      notes: "gel",
      polishes: [
        { shadeId: "1", role: "color" },
        { shadeId: "2", role: "topper" },
      ],
    });
    assert.equal(buildManiRequest({ entries, wornOn: "2026-10-18", notes: " " }).notes, null);
  });
});

describe("maniLoggedText", () => {
  it("names the day, and says when the photo is not there", () => {
    const today = "2026-10-18";
    assert.equal(maniLoggedText("2026-10-18", { today }), "Logged today's mani.");
    assert.equal(maniLoggedText("2026-10-17", { today, withoutPhoto: true }), "Logged yesterday's mani, without its photo.");
    assert.equal(maniLoggedText("2026-10-10", { today }), "Logged the mani from Sat, Oct 10.");
  });
});

describe("wear stats on a polish", () => {
  const coat = { id: "9", status: "owned", productCategory: "top_coat", triedAt: null, wearCount: 0 } as Polish;
  const color = { ...coat, id: "1", productCategory: "color", isUntried: true } as Polish;
  const stat = (shadeId: string, triedAt: string | null) => ({ shadeId, inventoryItemId: "1", wearCount: 1, lastWornAt: "2026-10-18", triedAt });

  it("a log makes a color polish tried; a coat was never untried", () => {
    assert.equal(withWearStat(color, [stat("1", "2026-10-18")]).isUntried, false);
    assert.equal(withWearStat(color, [stat("1", null)]).isUntried, true);
    assert.equal(withWearStat(coat, [stat("9", null)]).isUntried, false);
    assert.equal(withWearStat(color, [stat("2", "2026-10-18")]), color);
  });

  it("the line says untried for a color polish, and nothing about it for a coat", () => {
    assert.equal(wearLine(color), "Not worn yet · untried");
    assert.equal(wearLine(coat), "Not worn yet");
    assert.equal(wearLine({ ...coat, wearCount: 2, lastWornAt: "2026-10-18", triedAt: "2026-10-01T00:00:00Z" }, "2026-10-18"), "Worn 2× · last worn today · tried Thu, Oct 1");
    assert.equal(wearLine({ ...coat, wearCount: 1, lastWornAt: "2025-11-02", triedAt: "2025-11-02T00:00:00Z" }, "2026-10-18"), "Worn 1× · last worn Sun, Nov 2, 2025 · tried Sun, Nov 2, 2025");
  });
});

describe("closing the sheet", () => {
  const start: ManiDraft = { entries: [{ shadeId: "1", role: "color", brand: "B", name: "N" }], wornOn: "2026-12-27", notes: "", photo: null };

  it("knows a changed draft by its polishes, roles, day, notes and photo", () => {
    assert.equal(isManiDraftChanged({ ...start, notes: "  " }, start), false);
    for (const change of [{ entries: [] }, { entries: [{ ...start.entries[0], role: "accent" as const }] }, { wornOn: "2026-12-26" }, { notes: "chip" }, { photo: "data:" }]) {
      assert.equal(isManiDraftChanged({ ...start, ...change }, start), true, JSON.stringify(change));
    }
  });

  it("asks what fits: nothing, a draft, a lost answer, a lost photo", () => {
    const ask = (state: Partial<Parameters<typeof closeManiQuestion>[0]>) => closeManiQuestion({ changed: false, unconfirmed: false, photoLost: false, ...state })?.confirm ?? null;
    assert.deepEqual([ask({}), ask({ changed: true }), ask({ changed: true, unconfirmed: true }), ask({ photoLost: true })], [null, "Discard", "Leave", "Leave"]);
  });
});

describe("maniUndoneText", () => {
  it("speaks of tried only where a polish can be untried", () => {
    const stat = { wearCount: 0, triedAt: "2026-12-27" };
    assert.match(maniUndoneText(stat, "color"), /still counts as tried/);
    assert.match(maniUndoneText(stat, "topper"), /still counts as tried/);
    assert.equal(maniUndoneText(stat, "base_coat"), "Mani log undone.");
    assert.equal(maniUndoneText({ ...stat, wearCount: 1 }, "color"), "Mani log undone.");
  });
});
