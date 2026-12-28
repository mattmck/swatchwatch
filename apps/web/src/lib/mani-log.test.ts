import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Manicure, Polish } from "swatchwatch-shared";
import {
  addDays,
  allPages,
  addMonths,
  buildCalendarMonth,
  buildManicureRequest,
  calendarMonthRange,
  canLogPolish,
  defaultRoleFor,
  filterPickable,
  formatDateInWords,
  formatMonth,
  formatWornOn,
  byMonth,
  maniOf,
  initialManiPhotoDraft,
  isManiDraftChanged,
  maniErrorMessage,
  maniMatchesRequest,
  maniPhotoSaveAction,
  manicureHexes,
  monthOf,
  newClientRequestId,
  pickablePolishes,
  quickLogRequest,
  quickPicks,
  startOfWeek,
  toLocalIsoDate,
  validateManiForm,
  withSavedManicure,
  type ManiDraft,
  type ManiFormEntry,
} from "./mani-log";

function manicure(id: string, wornOn: string, polishes: Manicure["polishes"] = []): Manicure {
  return {
    id,
    wornOn,
    notes: null,
    photoImageId: null,
    photoUrl: null,
    polishes,
    createdAt: "2026-10-17T00:00:00.000Z",
    updatedAt: "2026-10-17T00:00:00.000Z",
  };
}

function mp(shadeId: string, role: Manicure["polishes"][number]["role"], hex: string, position = 0) {
  return { shadeId, inventoryItemId: null, role, position, brand: "B", name: `S${shadeId}`, vendorHex: hex };
}

function polish(id: string, extra: Partial<Polish> = {}): Polish {
  return {
    id,
    shadeId: id,
    userId: "1",
    brand: "Brand",
    name: `Shade ${id}`,
    color: "",
    createdAt: "",
    updatedAt: "",
    ...extra,
  } as Polish;
}

describe("date helpers", () => {
  it("formats local dates and does calendar arithmetic across month/year boundaries", () => {
    assert.equal(toLocalIsoDate(new Date(2026, 0, 5, 23, 30)), "2026-01-05");
    assert.equal(addDays("2026-10-31", 1), "2026-11-01");
    assert.equal(addDays("2026-01-01", -1), "2025-12-31");
    assert.equal(addDays("2026-03-28", 2), "2026-03-30", "no DST skips");
  });

  it("weeks start on Monday", () => {
    assert.equal(startOfWeek("2026-10-17"), "2026-10-12"); // Saturday
    assert.equal(startOfWeek("2026-10-12"), "2026-10-12"); // Monday
    assert.equal(startOfWeek("2026-10-18"), "2026-10-12"); // Sunday
  });

  it("months step across years, and any earlier month can be reached", () => {
    assert.equal(monthOf("2026-10-17"), "2026-10");
    assert.equal(addMonths("2026-01", -1), "2025-12");
    assert.equal(addMonths("2026-12", 1), "2027-01");
    assert.equal(addMonths("2026-10", -120), "2016-10");
  });

  it("a month's range covers the whole weeks it touches", () => {
    assert.deepEqual(calendarMonthRange("2026-10"), { from: "2026-09-28", to: "2026-11-01" });
    assert.deepEqual(calendarMonthRange("2027-02"), { from: "2027-02-01", to: "2027-02-28" }, "exactly four weeks");
    assert.deepEqual(calendarMonthRange("1900-01"), { from: "1900-01-01", to: "1900-02-04" }, "nothing before the API's first date");
  });

  it("writes months and dates in words", () => {
    assert.match(formatMonth("2026-12"), /2026/);
    const words = formatDateInWords("2026-12-24");
    assert.match(words, /24/);
    assert.match(words, /2026/);
    assert.doesNotMatch(words, /12/, "the month is a word");
  });

  it("formatWornOn says Today / Yesterday, else a short date (year only when different)", () => {
    assert.equal(formatWornOn("2026-10-17", "2026-10-17"), "Today");
    assert.equal(formatWornOn("2026-10-16", "2026-10-17"), "Yesterday");
    assert.match(formatWornOn("2026-10-12", "2026-10-17"), /12/);
    assert.doesNotMatch(formatWornOn("2026-10-12", "2026-10-17"), /2026/);
    assert.match(formatWornOn("2025-12-31", "2026-10-17"), /2025/);
  });
});

describe("maniOf", () => {
  it("names a mani in a sentence", () => {
    assert.equal(maniOf("2026-10-17", "2026-10-17"), "today's mani");
    assert.equal(maniOf("2026-10-16", "2026-10-17"), "yesterday's mani");
    assert.match(maniOf("2026-10-12", "2026-10-17"), /^the mani from .*12/);
  });
});

describe("byMonth", () => {
  it("keeps the order of the log, one group for each month", () => {
    const on = (id: string, wornOn: string) => ({ id, wornOn }) as Manicure;
    const months = byMonth([on("3", "2026-10-02"), on("2", "2026-10-01"), on("1", "2026-08-30")]);
    assert.deepEqual(months.map(({ month, manicures }) => [month, manicures.map((mani) => mani.id)]), [["2026-10", ["3", "2"]], ["2026-08", ["1"]]]);
    assert.deepEqual(byMonth([]), []);
  });
});

describe("buildCalendarMonth", () => {
  it("lays out the month's weeks, Monday to Sunday, with the day's manicures", () => {
    const weeks = buildCalendarMonth(
      [
        manicure("1", "2026-10-17", [mp("10", "base", "#111111"), mp("11", "color", "#FF0000", 1)]),
        manicure("2", "2026-10-17", [mp("11", "color", "#FF0000")]),
        manicure("3", "2026-09-28", [mp("12", "color", "#00FF00")]),
        manicure("4", "2026-08-01", [mp("12", "color", "#00FF00")]), // another month
      ],
      "2026-10",
      "2026-10-17"
    );
    assert.equal(weeks.length, 5);
    assert.ok(weeks.every((week) => week.length === 7));
    const [first] = weeks[0];
    assert.equal(first.date, "2026-09-28");
    assert.equal(first.inMonth, false, "the days before the 1st fill up its week");
    assert.deepEqual(first.hexes, ["#00FF00"]);
    const today = weeks[2][5];
    assert.equal(today.date, "2026-10-17");
    assert.equal(today.isToday && today.inMonth, true);
    assert.equal(today.manicures.length, 2);
    assert.deepEqual(today.hexes, ["#FF0000", "#111111"], "deduped, color before base");
    assert.equal(weeks[2][6].isFuture, true);
    assert.equal(weeks.flat().reduce((n, day) => n + day.manicures.length, 0), 3);
  });
});

describe("withSavedManicure", () => {
  const rows = [manicure("5", "2026-10-10"), manicure("3", "2026-10-08"), manicure("2", "2026-10-08")];
  const idsOf = (list: Manicure[]) => list.map((m) => m.id);

  it("puts a new mani in its place, newest first", () => {
    assert.deepEqual(idsOf(withSavedManicure(rows, manicure("6", "2026-10-08"))), ["5", "6", "3", "2"]);
  });
  it("replaces an edited one and moves it with its date", () => {
    assert.deepEqual(idsOf(withSavedManicure(rows, manicure("5", "2026-10-01"))), ["3", "2", "5"]);
  });
  it("drops one that no longer belongs", () => {
    assert.deepEqual(idsOf(withSavedManicure(rows, manicure("5", "2026-10-10"), () => false)), ["3", "2"]);
  });
});

describe("manicureHexes", () => {
  it("orders color, accent, topper, other, base and skips polishes without a hex", () => {
    const m = manicure("1", "2026-10-17", [
      mp("1", "base", "#000001"),
      mp("2", "topper", "#000002", 1),
      mp("3", "accent", "#000003", 2),
      mp("4", "color", "#000004", 3),
      { ...mp("5", "color", "", 4), vendorHex: undefined },
    ]);
    assert.deepEqual(manicureHexes(m), ["#000004", "#000003", "#000002", "#000001"]);
  });
});

describe("form helpers", () => {
  const entry = (shadeId: string, role: ManiFormEntry["role"] = "color"): ManiFormEntry => ({
    shadeId,
    role,
    brand: "B",
    name: `S${shadeId}`,
  });

  it("validates date, polishes, duplicates and notes", () => {
    const ok = { wornOn: "2026-10-17", entries: [entry("1")], notes: "" };
    assert.equal(validateManiForm(ok, "2026-10-17"), null);
    assert.match(validateManiForm({ ...ok, wornOn: "" }, "2026-10-17")!, /date/);
    assert.match(validateManiForm({ ...ok, wornOn: "2026-10-18" }, "2026-10-17")!, /future/, "tomorrow");
    assert.match(validateManiForm({ ...ok, entries: [] }, "2026-10-17")!, /at least one/);
    assert.match(validateManiForm({ ...ok, entries: [entry("1"), entry("1")] }, "2026-10-17")!, /twice/);
    assert.equal(validateManiForm({ ...ok, entries: [entry("1"), entry("1", "accent")] }, "2026-10-17"), null);
    assert.match(validateManiForm({ ...ok, notes: "x".repeat(2001) }, "2026-10-17")!, /2000/);
  });

  it("builds the API request in pick order, blank notes as null", () => {
    assert.deepEqual(
      buildManicureRequest({ wornOn: "2026-10-17", entries: [entry("2", "base"), entry("1")], notes: "  " }),
      {
        wornOn: "2026-10-17",
        notes: null,
        polishes: [
          { shadeId: "2", role: "base" },
          { shadeId: "1", role: "color" },
        ],
      }
    );
    assert.equal(buildManicureRequest({ wornOn: "2026-10-17", entries: [entry("1")], notes: " glossy " }).notes, "glossy");
  });

  it("toppers default to the topper role, everything else to color", () => {
    assert.equal(defaultRoleFor({ finishes: ["glitter", "topper"] }), "topper");
    assert.equal(defaultRoleFor({ finish: "creme" }), "color");
    // Product category wins (#349): coats go under/over, a topper is a topper even without the finish.
    assert.equal(defaultRoleFor({ finishes: ["glitter"], productCategory: "topper" }), "topper");
    assert.equal(defaultRoleFor({ productCategory: "base_coat" }), "base");
    assert.equal(defaultRoleFor({ productCategory: "treatment" }), "base");
    assert.equal(defaultRoleFor({ productCategory: "top_coat" }), "topper");
    assert.equal(defaultRoleFor({ productCategory: "accessory" }), "other");
    assert.equal(defaultRoleFor({ finishes: ["creme"], productCategory: "color" }), "color");
    assert.deepEqual(quickLogRequest({ id: "9", finishes: ["topper"] }, "2026-10-17"), {
      wornOn: "2026-10-17",
      polishes: [{ shadeId: "9", role: "topper" }],
    });
  });

  it("quickLogRequest adds companions in order, dropping duplicate shade/role pairs", () => {
    assert.deepEqual(
      quickLogRequest({ id: "1", finish: "creme" }, "2026-10-17", [
        { id: "2", role: "accent" },
        { id: "3", role: "topper" },
        { id: "2", role: "accent" },
        { id: "1", role: "color" },
      ]),
      {
        wornOn: "2026-10-17",
        polishes: [
          { shadeId: "1", role: "color" },
          { shadeId: "2", role: "accent" },
          { shadeId: "3", role: "topper" },
        ],
      }
    );
  });

  it("the picker offers owned polishes, filtered on brand + name terms", () => {
    const polishes = [
      polish("1", { status: "owned", brand: "Holo Taco", name: "Rainbow Bridge" }),
      polish("2", { status: "wishlist", brand: "Holo Taco", name: "Wish" }),
      polish("3", { status: "destash", brand: "ILNP", name: "Mega" }),
      polish("4", { brand: "Catalog", name: "Only" }),
    ];
    const pickable = pickablePolishes(polishes);
    assert.deepEqual(pickable.map((p) => p.id), ["1"]);
    assert.deepEqual(filterPickable(pickable, "holo bridge").map((p) => p.id), ["1"]);
    assert.deepEqual(filterPickable(pickable, "  ").map((p) => p.id), ["1"]);
  });

  it("never offers an accessory in the picker (#349)", () => {
    const rows = [
      { id: "1", brand: "A", name: "Red", status: "owned" },
      { id: "2", brand: "A", name: "Wand", status: "owned", productCategory: "accessory" },
      { id: "3", brand: "A", name: "Base", status: "owned", productCategory: "base_coat" },
    ] as Polish[];
    assert.deepEqual(pickablePolishes(rows).map((p) => p.id), ["3", "1"]);
  });

  it("only owned polishes can be logged, as in the picker and the API", () => {
    assert.equal(canLogPolish({ status: "owned" }), true);
    assert.equal(canLogPolish({ status: "owned", productCategory: "accessory" }), false);
    for (const status of ["wishlist", "destash", "archived", null, undefined] as const) {
      assert.equal(canLogPolish({ status }), false, String(status));
    }
  });
});

describe("quickPicks", () => {
  const rows = [
    ...[1, 2, 3, 4, 5].map((day) => polish(`worn${day}`, { lastWornAt: `2026-12-0${day}T00:00:00.000Z`, createdAt: "2026-01-01" })),
    ...[1, 2].map((day) => polish(`new${day}`, { createdAt: `2026-12-1${day}` })),
  ];
  const ids = (picked: string[]) => quickPicks(rows, new Set(picked)).map(({ title, polishes }) => [title, polishes.map((p) => p.id)]);

  it("offers the last worn, then the newest, each polish once", () => {
    assert.deepEqual(ids([]), [
      ["Worn last", ["worn5", "worn4", "worn3", "worn2"]],
      ["Newest in your collection", ["new2", "new1", "worn1"]],
    ]);
  });

  it("leaves out what is picked, and a group with nothing in it", () => {
    assert.deepEqual(ids(["worn5", "new2"])[0], ["Worn last", ["worn4", "worn3", "worn2", "worn1"]]);
    assert.deepEqual(quickPicks([polish("1", { createdAt: "2026-12-01" })], new Set()).map((g) => g.title), ["Newest in your collection"]);
    assert.deepEqual(quickPicks([], new Set()), []);
  });
});

describe("mani form draft", () => {
  const picked = (shadeId: string, role: ManiFormEntry["role"] = "color"): ManiFormEntry => ({ shadeId, role, brand: "B", name: "N" });
  const start: ManiDraft = { wornOn: "2026-10-17", notes: "glossy", entries: [picked("1")], photo: { kind: "none" } };

  it("is unchanged as opened, also when it opened with a polish picked", () => {
    assert.equal(isManiDraftChanged(start, start), false);
    assert.equal(isManiDraftChanged({ ...start, notes: " glossy " }, start), false, "only spaces around the notes");
    assert.equal(isManiDraftChanged({ ...start, entries: [picked("1")] }, start), false);
  });

  it("any change that closing would lose counts", () => {
    assert.equal(isManiDraftChanged({ ...start, wornOn: "2026-10-16" }, start), true);
    assert.equal(isManiDraftChanged({ ...start, notes: "chipped" }, start), true);
    assert.equal(isManiDraftChanged({ ...start, entries: [] }, start), true);
    assert.equal(isManiDraftChanged({ ...start, entries: [picked("1", "accent")] }, start), true);
    assert.equal(isManiDraftChanged({ ...start, photo: { kind: "pending", dataUrl: "data:," } }, start), true);
    const withPhoto: ManiDraft = { ...start, photo: { kind: "saved", imageId: "9", url: null } };
    assert.equal(isManiDraftChanged(withPhoto, withPhoto), false);
    assert.equal(isManiDraftChanged({ ...withPhoto, photo: { kind: "none" } }, withPhoto), true, "photo removed");
  });

  it("maniMatchesRequest tells whether an update is still needed", () => {
    const saved = { ...manicure("1", "2026-10-17", [mp("2", "topper", "#000000", 1), mp("1", "color", "#000000", 0)]), notes: "glossy" };
    const request = buildManicureRequest({ wornOn: "2026-10-17", notes: "glossy ", entries: [picked("1"), picked("2", "topper")] });
    assert.equal(maniMatchesRequest(saved, request), true);
    assert.equal(maniMatchesRequest(saved, { ...request, notes: null }), false);
    assert.equal(maniMatchesRequest(saved, { ...request, wornOn: "2026-10-16" }), false);
    assert.equal(maniMatchesRequest(saved, { ...request, polishes: [...request.polishes].reverse() }), false);
    assert.equal(maniMatchesRequest({ ...saved, notes: null }, { ...request, notes: null }), true);
  });

  it("newClientRequestId makes UUIDs, also where crypto.randomUUID is missing (http on a LAN)", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    assert.match(newClientRequestId(), uuid);
    const own = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      const made = [newClientRequestId(), newClientRequestId()];
      assert.match(made[0], uuid);
      assert.notEqual(made[0], made[1]);
    } finally {
      if (own) Object.defineProperty(crypto, "randomUUID", own);
      else delete (crypto as { randomUUID?: unknown }).randomUUID;
    }
  });

  it("maniErrorMessage words a time-out itself and passes on what the server said", () => {
    assert.match(maniErrorMessage(new DOMException("signal timed out", "TimeoutError"), "x"), /took too long/);
    assert.equal(maniErrorMessage(new Error("Only polishes you own can be logged as worn."), "x"), "Only polishes you own can be logged as worn.");
    assert.equal(maniErrorMessage("?", "Please try again."), "Please try again.");
  });
});

describe("allPages", () => {
  const pages = (sizes: number[], total: number) => {
    const asked: number[] = [];
    let id = 0;
    const rows = sizes.map((size) => Array.from({ length: size }, () => ({ id: String(id++) })));
    return { asked, load: async (page: number) => (asked.push(page), { rows: rows[page - 1] ?? [], total }) };
  };

  it("asks once when the first page has everything, and for the rest when it has not", async () => {
    const one = pages([3], 3);
    assert.equal((await allPages(one.load)).length, 3);
    assert.deepEqual(one.asked, [1]);
    const more = pages([200, 200, 1], 401);
    assert.equal((await allPages(more.load)).length, 401);
    assert.deepEqual(more.asked, [1, 2, 3]);
  });

  it("stops at the limit: 220 rows take two pages of 200, 200 take one", async () => {
    const past = pages([200, 200, 100], 500);
    assert.equal((await allPages(past.load, 220)).length, 220);
    assert.deepEqual(past.asked, [1, 2]);
    const exact = pages([200, 200, 100], 500);
    assert.equal((await allPages(exact.load, 200)).length, 200);
    assert.deepEqual(exact.asked, [1]);
  });

  it("ends when rows went away meanwhile, and keeps a row that moved between pages once", async () => {
    assert.equal((await allPages(pages([2], 5).load)).length, 2);
    const moved = [[{ id: "1" }, { id: "2" }], [{ id: "2" }]];
    assert.deepEqual(await allPages(async (page) => ({ rows: moved[page - 1], total: 3 })), [{ id: "1" }, { id: "2" }]);
  });
});

describe("mani form photo", () => {
  it("starts from the manicure's saved photo, or none", () => {
    assert.deepEqual(initialManiPhotoDraft({ photoImageId: "9", photoUrl: "http://x/api/images/v3.a" }), {
      kind: "saved",
      imageId: "9",
      url: "http://x/api/images/v3.a",
    });
    assert.deepEqual(initialManiPhotoDraft({ photoImageId: null, photoUrl: null }), { kind: "none" });
    assert.deepEqual(initialManiPhotoDraft(null), { kind: "none" });
  });

  it("uploads a pending photo, deletes a removed one and otherwise leaves it alone", () => {
    const pending = { kind: "pending", dataUrl: "data:image/jpeg;base64,AA" } as const;
    assert.deepEqual(maniPhotoSaveAction(pending, null), { kind: "upload", dataUrl: pending.dataUrl });
    assert.deepEqual(maniPhotoSaveAction(pending, { photoImageId: "9" }), { kind: "upload", dataUrl: pending.dataUrl });
    assert.deepEqual(maniPhotoSaveAction({ kind: "removed" }, { photoImageId: "9" }), { kind: "delete" });
    assert.deepEqual(maniPhotoSaveAction({ kind: "removed" }, { photoImageId: null }), { kind: "keep" });
    assert.deepEqual(maniPhotoSaveAction({ kind: "none" }, null), { kind: "keep" });
    assert.deepEqual(maniPhotoSaveAction({ kind: "saved", imageId: "9", url: null }, { photoImageId: "9" }), {
      kind: "keep",
    });
    // Never having had one is no wish to delete the one another device added.
    assert.deepEqual(maniPhotoSaveAction({ kind: "none" }, { photoImageId: "9" }), { kind: "keep" });
    // An upload without an answer may have left a photo that the saved mani does not show.
    assert.deepEqual(maniPhotoSaveAction({ kind: "removed" }, { photoImageId: null }, true), { kind: "delete" });
    assert.deepEqual(maniPhotoSaveAction({ kind: "none" }, { photoImageId: null }, true), { kind: "keep" });
  });
});
