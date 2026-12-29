import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureCheckResponse, CaptureReadSummary, CreateCardModel } from "swatchwatch-shared";
import type { CaptureVerdict } from "./capture-verdict";
import type { HoldReason } from "./inventory-mode";
import {
  addedNotice,
  checkFailedEntry,
  endInventoryRuns,
  entryName,
  heldNotice,
  INVENTORY_MODE_OFF,
  inventoryModeKeyOfShelf,
  inventoryModeStorageKey,
  noneOfTheseEntry,
  pickedEntry,
  readInventoryMode,
  runEntry,
  runSummary,
  runSummaryText,
  shelfRoom,
  unpickedEntry,
  waitingEntries,
  writeInventoryMode,
} from "./inventory-run";
import {
  EMPTY_SHELF,
  parseShelfEntries,
  readShelf,
  serializeShelfEntries,
  SHELF_MAX_AGE_MS,
  SHELF_MAX_ENTRIES,
  shelfQuickActions,
  shelfReducer,
  shelfStorageKey,
  writeShelf,
  withDupeHint,
  type ShelfAttempt,
  type ShelfEntry,
  type ShelfState,
} from "./rapid-add-shelf";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get length() {
      return data.size;
    },
    key: (i: number) => Array.from(data.keys())[i] ?? null,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

const card: CreateCardModel = {
  captureId: "c1",
  brand: "Tiny Brand",
  brandSource: "read",
  brandNeedsConfirm: true,
  shadeName: "Night",
  hex: "#112233",
  finish: "creme",
  gtin: null,
};
const readSoFar: CaptureReadSummary = {
  gtin: "4006381333931",
  brand: { name: "ILNP", source: "read", catalogMatch: true },
  shadeName: "Party",
  shadeNameListed: null,
  hex: "#AA3344",
  finish: null,
  newFields: [],
};
const check: CaptureCheckResponse = {
  captureId: "c1",
  status: "processing",
  outcome: "needs_question",
  questionKey: "candidate_select",
  confidence: 0.6,
  candidates: [],
  suggestedShade: {
    brandId: "3",
    brandName: "ILNP",
    brandSource: "read",
    shadeName: "Party",
    hex: "#AA3344",
    finish: null,
    gtin: null,
  },
};
const shade = (id: string, name: string) => ({
  entityType: "shade" as const,
  entityId: id,
  shadeId: id,
  display: `ILNP — ${name}`,
  confidence: 0.6,
  ownership: { relationship: "notOwned" as const },
  hex: "#AA3344",
});
const pick: CaptureVerdict = {
  kind: "pick",
  candidates: [shade("8", "Party Fowl"), shade("9", "Party Bus")],
  brandConflict: null,
  check,
};
const input = { captureId: "c1", run: "r1", now: 5000 };
const owned = (id: string, over: Partial<ShelfEntry> = {}): ShelfEntry => ({
  ...runEntry(
    { kind: "checked", relationship: "owned", display: "OPI — Red", shadeId: "1", quantity: 2, gtin: "" },
    { ...input, captureId: id, reason: "owned" },
  ),
  ...over,
});
const auto = (id: string, over: Partial<ShelfEntry> = {}): ShelfEntry => {
  const entry: ShelfEntry = { ...owned(id), verdict: "new", auto: "added", acted: "added", quantity: 1, ...over };
  delete entry.hold;
  return entry;
};
const reduce = (state: ShelfState, ...actions: Parameters<typeof shelfReducer>[1][]) => actions.reduce(shelfReducer, state);
const reload = (entries: readonly ShelfEntry[]) => parseShelfEntries(serializeShelfEntries(entries));

describe("a question on the shelf", () => {
  it("keeps the candidates and the suggested shade of a pick list through a reload", () => {
    const entry = runEntry(pick, { ...input, reason: "pick", readSoFar });
    assert.equal(entry.key, "capture:c1");
    assert.equal(entry.verdict, "pick");
    assert.deepEqual(entry.hold, { reason: "pick", state: "waiting" });
    assert.deepEqual(entry.candidates?.map((c) => c.shadeId), ["8", "9"]);
    assert.equal(entry.card?.shadeName, "Party");
    assert.deepEqual(reload([entry]), JSON.parse(JSON.stringify([entry])));
  });

  it("remembers the place the run was at when it was scanned, through a reload (#1117)", () => {
    const place = { id: "31", name: "Bin 3" };
    const entry = runEntry(pick, { ...input, reason: "pick", readSoFar, place });
    assert.deepEqual(reload([entry])[0].place, place);
    assert.equal("place" in runEntry(pick, { ...input, reason: "pick", place: null }), false);
    const stored = JSON.parse(serializeShelfEntries([entry]));
    assert.equal(parseShelfEntries(JSON.stringify([{ ...stored[0], place: { id: "1 OR 1=1", name: "x" } }]))[0].place, undefined);
  });

  it("keeps the create card, and what was read of a bottle nobody could name", () => {
    const create = runEntry({ kind: "create_card", card, brandConflict: null }, { ...input, reason: "create" });
    assert.equal(create.verdict, "create");
    assert.deepEqual(create.card, card);
    assert.deepEqual(reload([create])[0], create);

    const unknown = runEntry({ kind: "add", evidence: {} }, { ...input, reason: "unknown", readSoFar });
    assert.equal(entryName(unknown), "ILNP — Party");
    assert.equal(unknown.gtin, "4006381333931");
    assert.equal(unknown.hex, "#AA3344");
    assert.equal(checkFailedEntry({ ...input, readSoFar: null }).hold?.reason, "check_failed");
  });

  it("a question that cannot be read back still waits, as a bottle to scan again", () => {
    const entry = runEntry(pick, { ...input, reason: "pick" });
    const [broken] = parseShelfEntries(JSON.stringify([{ ...entry, candidates: "x" }]));
    assert.equal(broken.verdict, "not_found");
    assert.deepEqual(broken.hold, { reason: "unknown", state: "waiting" });
    const [odd] = parseShelfEntries(JSON.stringify([{ ...entry, hold: { reason: "from the future", state: "waiting" } }]));
    assert.deepEqual(odd.hold, { reason: "unknown", state: "waiting" });
  });

  it("keeps a brand that disagrees, also for a new shade after None of these", () => {
    const conflict = {
      hinted: { brandId: "1", name: "OPI", source: "hint" as const },
      read: { brandId: null, name: "ILNP", source: "read" as const },
    };
    const entry = runEntry(pick, { ...input, reason: "pick", brandConflict: conflict });
    assert.deepEqual(reload([entry])[0].conflict, conflict);
    assert.deepEqual(noneOfTheseEntry(entry).conflict, conflict);
    const [broken] = parseShelfEntries(JSON.stringify([{ ...entry, conflict: { hinted: conflict.hinted } }]));
    assert.equal(broken.conflict, undefined);
  });

  it("a shelf stored before inventory mode reads back as it was", () => {
    const old = {
      key: "gtin:111",
      captureId: "c0",
      gtin: "111",
      shadeId: "42",
      display: "OPI — Big Apple Red",
      hex: "#C1121F",
      verdict: "near_dupe",
      quantity: 2,
      dupe: { grade: "high", name: "Zoya Pixie" },
      acted: "added",
      firstScannedAt: 1,
      lastScannedAt: 2,
      scanCount: 3,
    };
    const storage = memoryStorage({ [shelfStorageKey("7")]: JSON.stringify({ savedAt: 1000, entries: [old] }) });
    const entries = readShelf(storage, shelfStorageKey("7"), 2000);
    assert.deepEqual(entries, [old]);
    assert.deepEqual(waitingEntries(entries), []);
    // Seven days without a change drop it, waiting bottles included.
    writeShelf(storage, shelfStorageKey("7"), [owned("c1")], 2000);
    assert.equal(readShelf(storage, shelfStorageKey("7"), 2000 + SHELF_MAX_AGE_MS).length, 1);
    assert.equal(readShelf(storage, shelfStorageKey("7"), 2001 + SHELF_MAX_AGE_MS).length, 0);
  });
});

const attempt: ShelfAttempt = { id: "s1", status: "owned" };

describe("the shelf in a run", () => {
  it("a bottle typed in answers its own scan, not another with the same barcode", () => {
    const unknown = (id: string, reason: "unknown" | "check_failed") => ({
      ...checkFailedEntry({ ...input, captureId: id, readSoFar }),
      hold: { reason, state: "waiting" as const },
    });
    const state = reduce(
      EMPTY_SHELF,
      { type: "run_result", entry: unknown("a", "check_failed") },
      { type: "run_result", entry: unknown("b", "unknown") },
      { type: "manual_saved", save: { captureId: "a", gtin: readSoFar.gtin!, shadeId: "70", display: "X", status: "owned" } },
    );
    assert.deepEqual(state.entries.map((e) => [e.captureId, e.acted]), [["b", undefined], ["a", "added"]]);
  });

  it("asks once about the same shade scanned again, and separately about an add of it on its way", () => {
    const state = reduce(
      EMPTY_SHELF,
      { type: "run_result", entry: owned("a") },
      { type: "run_result", entry: owned("b", { lastScannedAt: 9000 }) },
    );
    assert.equal(state.entries.length, 1);
    assert.deepEqual([state.entries[0].scanCount, state.entries[0].lastScannedAt], [2, 9000]);

    const adding = (id: string) => owned(id, { hold: { reason: "save_failed", state: "waiting" } });
    const two = reduce(EMPTY_SHELF, { type: "run_result", entry: adding("a") }, { type: "run_result", entry: adding("b") });
    assert.equal(two.entries.length, 2);
  });

  it("an add stops waiting when it lands, and an undo leaves no trace of the bottle", () => {
    const adding = owned("a", { verdict: "new", quantity: undefined, hold: { reason: "save_failed", state: "waiting" } });
    const added = reduce(EMPTY_SHELF, { type: "run_result", entry: adding }, { type: "auto_added", key: "capture:a" });
    assert.deepEqual(waitingEntries(added.entries), []);
    assert.deepEqual(shelfQuickActions(added.entries[0]), ["undo", "bought_another"]);

    const undone = reduce(added, { type: "auto_undone", key: "capture:a" }).entries[0];
    assert.deepEqual([undone.auto, undone.acted, undone.quantity], ["undone", undefined, undefined]);
    assert.deepEqual(shelfQuickActions(undone), ["add", "wishlist"]);
    const oneLess = reduce(added, { type: "auto_undone", key: "capture:a", quantity: 1 }).entries[0];
    assert.deepEqual([oneLess.acted, oneLess.quantity], ["added", 1]);
  });

  it("an add the server says was not this scan's loses its Undo and keeps the bottle", () => {
    const [entry] = reduce({ ...EMPTY_SHELF, entries: [auto("a")] }, { type: "auto_disowned", key: "capture:a" }).entries;
    assert.deepEqual([entry.auto, entry.acted], [undefined, "added"]);
    assert.equal(shelfQuickActions(entry).includes("undo"), false);
  });

  it("an add that found the polish on the list asks about it", () => {
    const adding = owned("a", { verdict: "new", hold: { reason: "save_failed", state: "waiting" } });
    const [entry] = reduce(
      EMPTY_SHELF,
      { type: "run_result", entry: adding },
      { type: "held", key: "capture:a", reason: "owned", quantity: 3 },
    ).entries;
    assert.deepEqual([entry.verdict, entry.quantity, entry.hold], ["owned", 3, { reason: "owned", state: "waiting" }]);
  });

  it("answers finish a question: a save, the manual form, and a skip can be opened again", () => {
    const state = reduce(EMPTY_SHELF, { type: "run_result", entry: owned("a") });
    assert.deepEqual(shelfQuickActions(state.entries[0]), ["review"]);
    const saved = reduce(
      state,
      { type: "attempt", key: "capture:a", attempt },
      { type: "acted", key: "capture:a", acted: "bought_another", quantity: 3 },
    ).entries[0];
    assert.deepEqual([saved.hold?.state, saved.attempt], ["done", undefined]);
    const skipped = reduce(state, { type: "hold_state", key: "capture:a", state: "skipped" }).entries;
    assert.deepEqual(waitingEntries(skipped), []);
    assert.deepEqual(shelfQuickActions(skipped[0]), ["review"]);

    const create = runEntry({ kind: "create_card", card, brandConflict: null }, { ...input, reason: "create" });
    const typed = reduce(
      EMPTY_SHELF,
      { type: "run_result", entry: create },
      { type: "manual_saved", save: { captureId: "c1", shadeId: "70", display: "Tiny Brand — Night", status: "owned" } },
    ).entries[0];
    assert.deepEqual([typed.acted, typed.hold?.state, typed.shadeId], ["added", "done", "70"]);
  });

  it("an unconfirmed save survives a reload, and not a change of the question", () => {
    const state = reduce(
      EMPTY_SHELF,
      { type: "run_result", entry: owned("a") },
      { type: "attempt", key: "capture:a", attempt },
    );
    assert.deepEqual(reload(state.entries)[0].attempt, attempt);
    const other = reduce(state, { type: "replaced", key: "capture:a", entry: unpickedEntry(state.entries[0]) });
    assert.equal(other.entries[0].attempt, undefined);
    const declined = reduce(state, { type: "hold_state", key: "capture:a", state: "done" });
    assert.equal(declined.entries[0].attempt, undefined);
  });

  it("Clear keeps what waits, and what this run can still undo", () => {
    const entries = [owned("a"), auto("b"), auto("c", { run: "r0" }), owned("d", { hold: { reason: "owned", state: "done" } })];
    const cleared = (run: string | null) => reduce({ ...EMPTY_SHELF, entries }, { type: "cleared", run }).entries.map((e) => e.captureId);
    assert.deepEqual(cleared("r1"), ["a", "b"]);
    assert.deepEqual(cleared(null), ["a"]);
  });
});

describe("the shelf's limit", () => {
  const full = (entry: (id: string) => ShelfEntry) => Array.from({ length: SHELF_MAX_ENTRIES }, (_, i) => entry(`x${i}`));

  it("drops the oldest finished bottle, never one that waits or can be undone", () => {
    const entries = [
      ...full((id) => owned(id, { shadeId: id })).slice(2),
      auto("finished", { run: "r0" }),
      auto("undoable"),
    ];
    const next = reduce({ ...EMPTY_SHELF, entries }, { type: "run_result", entry: owned("new", { shadeId: "new" }) }).entries;
    assert.equal(next.length, SHELF_MAX_ENTRIES);
    assert.equal(next[0].captureId, "new");
    assert.equal(next.some((entry) => entry.captureId === "finished"), false);
    assert.equal(next.some((entry) => entry.captureId === "undoable"), true);
    assert.equal(waitingEntries(next).length, SHELF_MAX_ENTRIES - 1);
  });

  it("says so before anything is dropped, and stops the run when nothing may be", () => {
    assert.equal(shelfRoom([], "r1"), "free");
    assert.equal(shelfRoom(full((id) => auto(id, { run: "r0" })).slice(11), "r1"), "free");
    assert.equal(shelfRoom(full((id) => auto(id, { run: "r0" })).slice(10), "r1"), "nearly");
    assert.equal(shelfRoom(full((id) => auto(id, { run: "r0" })), "r1"), "nearly");
    assert.equal(shelfRoom(full((id) => auto(id)), "r1"), "full");
    // One place stays free for the bottle in the hand.
    assert.equal(shelfRoom(full((id) => auto(id)).slice(1), "r1"), "full");
    assert.equal(shelfRoom(full((id) => auto(id)).slice(2), "r1"), "nearly");
    // The run is over: its bottles are finished ones for the next.
    assert.equal(shelfRoom(full((id) => auto(id)), "r2"), "nearly");
    // An ordinary scan does not push a waiting bottle off either.
    const waiting = full((id) => owned(id, { shadeId: id }));
    const scanned = { ...auto("late"), run: undefined, auto: undefined };
    assert.deepEqual(reduce({ ...EMPTY_SHELF, entries: waiting }, { type: "scanned", entry: scanned }).entries, waiting);
  });
});

describe("answering a pick list", () => {
  const entry = runEntry(pick, { ...input, reason: "pick" });
  const [candidate] = entry.candidates!;
  const hint = {
    shadeId: "8",
    best: { brand: "OPI", name: "Red", grade: "high" },
    dupeCount: 1,
    highCount: 1,
  } as Parameters<typeof pickedEntry>[3];

  it("asks what the polish is to the user now", () => {
    const cases: [Parameters<typeof pickedEntry>[2], Parameters<typeof pickedEntry>[3], HoldReason][] = [
      [{ status: "owned", quantity: 2, inventoryItemId: "5" }, hint, "owned"],
      [{ status: "wishlist", quantity: 0, inventoryItemId: "5" }, null, "wishlist"],
      [{ status: "archived", quantity: 0, inventoryItemId: "5" }, null, "had_before"],
      [{ quantity: 0 }, hint, "near_dupe"],
      [{ quantity: 0 }, null, "confirm"],
    ];
    for (const [current, dupes, reason] of cases) {
      const picked = pickedEntry(entry, candidate, current, dupes);
      assert.equal(picked.hold?.reason, reason);
      assert.equal(picked.shadeId, "8");
      assert.deepEqual(unpickedEntry(picked), entry, "and the list is still there");
    }
  });

  const similar = { ...hint!, best: { ...hint!.best!, grade: "medium" as const }, dupeCount: 2, highCount: 0 };

  it("holds a picked shade for a close dupe only, and mentions similar ones (#1041)", () => {
    const picked = pickedEntry(entry, candidate, { quantity: 0 }, similar);
    assert.deepEqual([picked.hold?.reason, picked.verdict, picked.dupe, picked.similarCount], ["confirm", "new", undefined, 2]);
    assert.deepEqual(unpickedEntry(picked), entry, "and the list is still there");
    const close = pickedEntry(entry, candidate, { quantity: 0 }, hint);
    assert.deepEqual([close.hold?.reason, close.verdict, close.similarCount], ["near_dupe", "near_dupe", undefined]);
    assert.equal(pickedEntry(entry, candidate, { status: "wishlist", inventoryItemId: "5" }, similar).similarCount, undefined);
  });

  it("looked up again, the same bottle meets the same rule (#1041)", () => {
    const verdict = { kind: "checked", relationship: "notOwned", display: "OPI — Red", shadeId: "8", gtin: "" } as const;
    const found = runEntry(verdict, { ...input, reason: "confirm" });
    const again = withDupeHint(found, similar);
    assert.deepEqual([again.hold?.reason, again.verdict, again.similarCount], ["confirm", "new", 2]);
    const close = withDupeHint(again, hint);
    assert.deepEqual([close.hold?.reason, close.verdict, close.dupe?.name, close.similarCount], ["near_dupe", "near_dupe", "OPI Red", undefined]);
    assert.deepEqual(withDupeHint(found, null), found);
  });

  it("None of these offers the new shade that was read, else a bottle to type in", () => {
    const none = noneOfTheseEntry(entry);
    assert.deepEqual([none.verdict, none.hold?.reason, none.candidates], ["create", "create", undefined]);
    const bare = noneOfTheseEntry({ ...entry, card: undefined });
    assert.deepEqual([bare.verdict, bare.hold?.reason], ["not_found", "unknown"]);
  });
});

describe("the summary", () => {
  it("counts each bottle of the run once, by what became of it", () => {
    const done = (reason: HoldReason, over: Partial<ShelfEntry> = {}) => owned("x", { hold: { reason, state: "done" }, ...over });
    const summary = runSummary(
      [
        auto("a"),
        auto("b"),
        auto("other", { run: "r0" }),
        auto("c", { auto: "undone", acted: undefined }),
        done("owned"),
        done("owned", { acted: "bought_another" }),
        done("create", { acted: "added" }),
        done("wishlist"),
        done("near_dupe", { acted: "wishlisted" }),
        owned("s", { hold: { reason: "pick", state: "skipped" } }),
        owned("w"),
      ],
      "r1",
    );
    assert.deepEqual(summary, {
      added: 2,
      alreadyOwned: 1,
      addedByHand: 2,
      wishlisted: 1,
      notAdded: 1,
      undone: 1,
      skipped: 1,
      waiting: 1,
    });
    assert.equal(
      runSummaryText(summary),
      "2 added, 1 already owned, 2 added by hand, 1 put on the wishlist, 1 not added, 1 taken back, 1 skipped, 1 still waiting",
    );
    assert.equal(runSummaryText(runSummary([], "r1")), "0 added");
  });

  it("a bottle taken back while another scan of it stays is taken back, not added by hand (#1152)", () => {
    const again = owned("b", { hold: { reason: "owned", state: "waiting" } });
    const both = reduce(
      { ...EMPTY_SHELF, entries: [again, auto("a")] },
      { type: "acted", key: "capture:b", acted: "bought_another", quantity: 2 },
      { type: "auto_undone", key: "capture:a", quantity: 1 },
    );
    assert.equal(runSummaryText(runSummary(both.entries, "r1")), "0 added, 1 added by hand, 1 taken back");
    // Added again by hand: it is in the collection, by hand, and taken back no more.
    const undone = reduce({ ...EMPTY_SHELF, entries: [auto("a")] }, { type: "auto_undone", key: "capture:a" });
    const back = reduce(undone, { type: "acted", key: "capture:a", acted: "added", quantity: 1 });
    assert.equal(runSummaryText(runSummary(back.entries, "r1")), "0 added, 1 added by hand");
    // The same from its card.
    const saved = reduce(undone, { type: "verdict_updated", key: "capture:a", entry: { ...undone.entries[0], acted: "added" } });
    assert.equal(runSummaryText(runSummary(saved.entries, "r1")), "0 added, 1 added by hand");
  });
});

describe("what is said", () => {
  it("names the bottle and why it waits", () => {
    assert.deepEqual(addedNotice(auto("a")), { tone: "added", text: "Added OPI Red", undoKey: "capture:a" });
    assert.equal(heldNotice(owned("a")).text, "OPI Red waits for you: already in your collection");
    assert.equal(
      heldNotice(runEntry({ kind: "add", evidence: {} }, { ...input, reason: "unknown" })).text,
      "This bottle waits for you: we couldn't tell what it is",
    );
  });
});

describe("the switch", () => {
  it("is off until turned on, per user, and off for anything it cannot read", () => {
    const storage = memoryStorage();
    const key = inventoryModeKeyOfShelf(shelfStorageKey("7"));
    assert.equal(key, inventoryModeStorageKey("7"));
    assert.equal(inventoryModeKeyOfShelf(shelfStorageKey(null)), inventoryModeStorageKey(null));
    assert.deepEqual(readInventoryMode(storage, key), INVENTORY_MODE_OFF);
    writeInventoryMode(storage, key, { on: true, run: "r1", aloud: false, undone: ["7"] });
    assert.deepEqual(readInventoryMode(storage, key), { on: true, run: "r1", aloud: false, undone: ["7"] });
    assert.deepEqual(readInventoryMode(storage, inventoryModeStorageKey("8")), INVENTORY_MODE_OFF);
    for (const raw of ["{", "null", "[]", '{"on":"true","run":"r"}']) {
      storage.setItem(key, raw);
      assert.equal(readInventoryMode(storage, key).on, false, raw);
    }
  });

  it("a sign-out ends the run and what it took back, and keeps the switch as the user left it", () => {
    const storage = memoryStorage();
    writeInventoryMode(storage, inventoryModeStorageKey("7"), { on: true, run: "r1", aloud: true, undone: ["7"] });
    storage.setItem("other", "x");
    endInventoryRuns(storage);
    assert.deepEqual(readInventoryMode(storage, inventoryModeStorageKey("7")), { on: true, run: null, aloud: true, undone: [] });
    assert.equal(storage.getItem("other"), "x");
  });
});
