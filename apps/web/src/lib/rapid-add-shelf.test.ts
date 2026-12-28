import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishDupeHint } from "swatchwatch-shared";
import {
  clearAllShelves,
  EMPTY_SHELF,
  formatShelfAge,
  isShelfExpired,
  leaveManualSave,
  manualSaveNotice,
  parseShelfEntries,
  readShelf,
  serializeShelfEntries,
  SHELF_MAX_AGE_MS,
  SHELF_MAX_ENTRIES,
  shelfActionEvent,
  shelfCounts,
  shelfDupeFromHint,
  similarCountFromHint,
  shelfEntryFromVerdict,
  shelfNeedsDupeCheck,
  shelfQuantity,
  shelfQuickActions,
  shelfReducer,
  shelfStartsEntry,
  shelfStatus,
  shelfStorageKey,
  takeManualSave,
  writeShelf,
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

function entry(overrides: Partial<ShelfEntry> = {}): ShelfEntry {
  return {
    key: "gtin:012345678905",
    captureId: "c1",
    gtin: "012345678905",
    verdict: "new",
    shadeId: "42",
    display: "OPI — Big Apple Red",
    firstScannedAt: 1000,
    lastScannedAt: 1000,
    scanCount: 1,
    ...overrides,
  };
}

describe("shelfEntryFromVerdict", () => {
  const ctx = { captureId: "c1", now: 5000 };

  it("maps a checked barcode match by relationship", () => {
    const owned = shelfEntryFromVerdict(
      { kind: "checked", relationship: "owned", display: "A", gtin: "111", shadeId: "1", quantity: 2, hex: "#FF0000" },
      ctx,
    );
    assert.equal(owned?.key, "gtin:111");
    assert.equal(owned?.verdict, "owned");
    assert.equal(owned?.quantity, 2);
    assert.equal(owned?.hex, "#FF0000");
    assert.equal(owned?.acted, undefined);

    const wish = shelfEntryFromVerdict({ kind: "checked", relationship: "wishlisted", display: "A", gtin: "111" }, ctx);
    assert.equal(wish?.verdict, "wishlist");

    const fresh = shelfEntryFromVerdict(
      { kind: "checked", relationship: "notOwned", display: "A", gtin: "111", wishlistedNow: true },
      ctx,
    );
    assert.equal(fresh?.verdict, "new");
    assert.equal(fresh?.acted, "wishlisted");
  });

  it("maps a near-dupe verdict to a near_dupe entry that needs no second dupe lookup", () => {
    const entry = shelfEntryFromVerdict(
      {
        kind: "near_dupe",
        display: "Zoya Pixie",
        shadeId: "5",
        gtin: "111",
        hex: "#C0101E",
        dupeKind: "dupe-owned",
        dupes: {
          target: { shadeId: "5", displayHex: "#C0101E", displayHexSource: "vendor", finishes: [] },
          dupes: [
            {
              shadeId: "7",
              brand: "OPI",
              name: "Big Apple Red",
              finishes: [],
              displayHex: "#C1121F",
              displayHexSource: "vendor",
              distance: 0.02,
              colorGrade: "high",
              grade: "high",
              finishCompatibility: "same",
            },
          ],
          dupeCount: 1,
          highCount: 1,
          candidateCount: 3,
        },
      },
      ctx,
    );
    assert.equal(entry?.key, "gtin:111");
    assert.equal(entry?.verdict, "near_dupe");
    assert.deepEqual(entry?.dupe, { grade: "high", name: "OPI Big Apple Red" });
    assert.equal(entry && shelfNeedsDupeCheck(entry), false);
  });

  it("maps an unknown barcode to not found", () => {
    const e = shelfEntryFromVerdict({ kind: "unknown_barcode", gtin: "999", format: "ean_13" }, ctx);
    assert.deepEqual(
      { key: e?.key, verdict: e?.verdict, format: e?.format },
      { key: "gtin:999", verdict: "not_found", format: "ean_13" },
    );
  });

  it("keys finalize verdicts by capture and marks them acted", () => {
    const owned = shelfEntryFromVerdict(
      { kind: "owned", display: "A", inventoryItemId: "9", shadeId: "1", previousQuantity: 1, quantity: 2 },
      ctx,
    );
    assert.equal(owned?.key, "capture:c1");
    assert.equal(owned?.acted, "bought_another");
    assert.equal(owned?.quantity, 2);

    const restored = shelfEntryFromVerdict(
      { kind: "owned", display: "A", inventoryItemId: "9", previousQuantity: 1, quantity: 2 },
      { ...ctx, quantityRestored: true },
    );
    assert.equal(restored?.acted, undefined);
    assert.equal(restored?.quantity, 1);

    const added = shelfEntryFromVerdict({ kind: "added", display: "A", priorOwnership: "none" }, ctx);
    assert.equal(added?.verdict, "new");
    assert.equal(added?.acted, "added");
  });

  it("keeps the evidence of a not-found label scan and needs a key", () => {
    const e = shelfEntryFromVerdict({ kind: "add", evidence: { brand: "OPI", shadeName: "Red" } }, ctx);
    assert.equal(e?.verdict, "not_found");
    assert.equal(e?.brand, "OPI");
    assert.equal(shelfEntryFromVerdict({ kind: "add", evidence: {} }, { now: 1, captureId: null }), null);
  });
});

describe("shelfReducer", () => {
  it("appends newest first and caps the list", () => {
    let state: ShelfState = EMPTY_SHELF;
    state = shelfReducer(state, { type: "scanned", entry: entry({ key: "a" }) });
    state = shelfReducer(state, { type: "scanned", entry: entry({ key: "b" }) });
    assert.deepEqual(
      state.entries.map((e) => e.key),
      ["b", "a"],
    );
    for (let i = 0; i < SHELF_MAX_ENTRIES + 5; i += 1) {
      state = shelfReducer(state, { type: "scanned", entry: entry({ key: `k${i}` }) });
    }
    assert.equal(state.entries.length, SHELF_MAX_ENTRIES);
  });

  it("flags a repeat scan in place instead of appending", () => {
    let state = shelfReducer(EMPTY_SHELF, { type: "scanned", entry: entry({ key: "a", acted: "wishlisted" }) });
    state = shelfReducer(state, { type: "scanned", entry: entry({ key: "b" }) });
    state = shelfReducer(state, {
      type: "scanned",
      entry: entry({ key: "a", captureId: "c2", firstScannedAt: 9000, lastScannedAt: 9000 }),
    });
    assert.equal(state.entries.length, 2);
    assert.equal(state.repeatKey, "a");
    const a = state.entries.find((e) => e.key === "a")!;
    assert.equal(a.scanCount, 2);
    assert.equal(a.firstScannedAt, 1000);
    assert.equal(a.lastScannedAt, 9000);
    assert.equal(a.acted, "wishlisted", "an earlier action is kept");
    assert.deepEqual(
      state.entries.map((e) => e.key),
      ["b", "a"],
      "position is kept",
    );
    state = shelfReducer(state, { type: "scanned", entry: entry({ key: "c" }) });
    assert.equal(state.repeatKey, null);
  });

  it("updates the scan's entry from a later verdict of the same session", () => {
    const start = shelfReducer(EMPTY_SHELF, { type: "scanned", entry: entry({ verdict: "wishlist" }) });
    const after = shelfReducer(start, {
      type: "verdict_updated",
      key: "gtin:012345678905",
      entry: entry({ key: "capture:c1", verdict: "new", acted: "added", quantity: 1 }),
    });
    assert.equal(after.entries[0].verdict, "wishlist", "the chip keeps the scanned state");
    assert.equal(after.entries[0].acted, "added");
    assert.equal(shelfStatus(after.entries[0]), "owned");

    const unknown = shelfReducer(EMPTY_SHELF, {
      type: "scanned",
      entry: entry({ verdict: "not_found", shadeId: undefined, display: undefined }),
    });
    const learned = shelfReducer(unknown, {
      type: "verdict_updated",
      key: "gtin:012345678905",
      entry: entry({ key: "capture:c1", verdict: "new", acted: "added", display: "Found" }),
    });
    assert.equal(learned.entries[0].verdict, "new", "a label photo can find a not-found bottle");
    assert.equal(learned.entries[0].display, "Found");

    const undone = shelfReducer(
      shelfReducer(EMPTY_SHELF, { type: "scanned", entry: entry({ verdict: "owned", acted: "bought_another" }) }),
      { type: "verdict_updated", key: "gtin:012345678905", entry: entry({ verdict: "owned", quantity: 1 }), clearActed: true },
    );
    assert.equal(undone.entries[0].acted, undefined);
  });

  it("routes a scan's verdicts to one entry until Scan next", () => {
    let state = shelfReducer(EMPTY_SHELF, { type: "verdict", entry: entry({ verdict: "not_found", key: "gtin:1" }) });
    assert.equal(state.currentKey, "gtin:1");
    assert.equal(shelfStartsEntry(state), false);
    // The label photo finalizes under a capture key: still the same entry.
    state = shelfReducer(state, { type: "verdict", entry: entry({ key: "capture:c1", verdict: "new", acted: "added" }) });
    assert.equal(state.entries.length, 1);
    assert.equal(state.entries[0].acted, "added");
    state = shelfReducer(state, { type: "scan_ended" });
    assert.equal(shelfStartsEntry(state), true);
    state = shelfReducer(state, { type: "verdict", entry: entry({ key: "gtin:2" }) });
    assert.equal(state.entries.length, 2);
    // Re-scanning the first bottle flags it and makes it current.
    state = shelfReducer(shelfReducer(state, { type: "scan_ended" }), { type: "verdict", entry: entry({ key: "gtin:1", captureId: "c3" }) });
    assert.equal(state.entries.length, 2);
    assert.equal(state.repeatKey, "gtin:1");
    assert.equal(state.currentKey, "gtin:1");
    // Clearing mid-scan: the next verdict starts afresh.
    state = shelfReducer(state, { type: "cleared" });
    assert.equal(shelfStartsEntry(state), true);
  });

  it("records actions and dupes", () => {
    let state = shelfReducer(EMPTY_SHELF, { type: "scanned", entry: entry() });
    state = shelfReducer(state, { type: "dupe_resolved", key: "gtin:012345678905", dupe: { grade: "medium", name: "X Y" } });
    assert.equal(state.entries[0].verdict, "near_dupe");
    // Only similar colors: counted, and no reason to call it a dupe.
    const similar = shelfReducer(shelfReducer(EMPTY_SHELF, { type: "scanned", entry: entry() }), {
      type: "dupe_resolved", key: "gtin:012345678905", dupe: null, similarCount: 3,
    });
    assert.deepEqual([similar.entries[0].verdict, similar.entries[0].dupe, similar.entries[0].similarCount], ["new", undefined, 3]);
    state = shelfReducer(state, { type: "acted", key: "gtin:012345678905", acted: "added", quantity: 1 });
    assert.equal(state.entries[0].acted, "added");
    assert.equal(state.entries[0].quantity, 1);
    assert.equal(shelfReducer(state, { type: "acted", key: "missing", acted: "added" }), state);
    assert.deepEqual(shelfReducer(state, { type: "cleared" }), EMPTY_SHELF);
  });
});

describe("shelf views", () => {
  it("counts by the scanned verdict", () => {
    const counts = shelfCounts([
      { verdict: "owned" },
      { verdict: "wishlist" },
      { verdict: "new" },
      { verdict: "near_dupe" },
      { verdict: "not_found" },
      { verdict: "not_found" },
    ]);
    assert.deepEqual(counts, { total: 6, owned: 1, wishlist: 1, new: 2, nearDupe: 1, notFound: 2, pick: 0 });
  });

  it("offers the quick actions for the entry's current state", () => {
    assert.deepEqual(shelfQuickActions(entry()), ["add", "wishlist"]);
    assert.deepEqual(shelfQuickActions(entry({ verdict: "near_dupe" })), ["add", "wishlist"]);
    assert.deepEqual(shelfQuickActions(entry({ acted: "wishlisted" })), ["add"]);
    assert.deepEqual(shelfQuickActions(entry({ verdict: "wishlist" })), ["add"]);
    assert.deepEqual(shelfQuickActions(entry({ acted: "added" })), ["bought_another"]);
    assert.deepEqual(shelfQuickActions(entry({ verdict: "owned" })), ["bought_another"]);
    assert.deepEqual(shelfQuickActions(entry({ verdict: "not_found" })), ["manual"]);
    assert.deepEqual(shelfQuickActions(entry({ shadeId: undefined })), ["add"], "SKU without a shade: finalize");
    assert.deepEqual(shelfQuickActions(entry({ shadeId: undefined, captureId: null })), []);
  });

  it("asks for dupes only for unowned catalog shades", () => {
    assert.equal(shelfNeedsDupeCheck(entry()), true);
    assert.equal(shelfNeedsDupeCheck(entry({ verdict: "wishlist" })), false);
    assert.equal(shelfNeedsDupeCheck(entry({ shadeId: undefined })), false);
    assert.equal(shelfNeedsDupeCheck(entry({ acted: "added" })), false);
  });

  it("reads the best dupe from a hint", () => {
    const hint = {
      shadeId: "42",
      best: { shadeId: "7", brand: "Zoya", name: "Sooki", grade: "high" },
      dupeCount: 1,
      highCount: 1,
    } as unknown as PolishDupeHint;
    assert.deepEqual(shelfDupeFromHint(hint), { grade: "high", name: "Zoya Sooki" });
    assert.equal(shelfDupeFromHint({ ...hint, best: null }), null);
    const similar = { ...hint, best: { ...hint.best!, grade: "medium" as const }, dupeCount: 3, highCount: 0 };
    assert.equal(shelfDupeFromHint(similar), null, "a similar color is no dupe (#1041)");
    assert.deepEqual([similarCountFromHint(similar), similarCountFromHint(hint), similarCountFromHint(null)], [3, undefined, undefined]);
    assert.equal(shelfDupeFromHint(undefined), null);
  });

  it("formats ages", () => {
    assert.equal(formatShelfAge(0, 10_000), "just now");
    assert.equal(formatShelfAge(0, 120_000), "2 min ago");
    assert.equal(formatShelfAge(0, 2 * 3_600_000), "2 h ago");
    assert.equal(formatShelfAge(10_000, 0), "just now");
  });

  it("builds the telemetry event", () => {
    assert.deepEqual(shelfActionEvent("add", 3, "new"), {
      name: "rapid_add.shelf_action",
      properties: { action: "add", shelfSize: 3, verdict: "new" },
    });
    assert.deepEqual(shelfActionEvent("clear", 0).properties, { action: "clear", shelfSize: 0 });
  });
});

describe("shelf storage", () => {
  it("keys per user", () => {
    assert.equal(shelfStorageKey("12"), "swatchwatch.rapid-add.shelf:12");
    assert.equal(shelfStorageKey(null), "swatchwatch.rapid-add.shelf");
  });

  it("round-trips entries and drops anything else", () => {
    const stored = serializeShelfEntries([
      { ...entry({ hex: "#AABBCC", dupe: { grade: "medium", name: "X" } }), dataUrl: "data:image/png;base64,AAAA" } as ShelfEntry,
    ]);
    assert.ok(!stored.includes("data:image"), "image data is never stored");
    const [back] = parseShelfEntries(stored);
    assert.equal(back.hex, "#AABBCC");
    assert.deepEqual(back.dupe, { grade: "medium", name: "X" });
    assert.equal(back.display, "OPI — Big Apple Red");
  });

  it("rejects corrupt storage and malformed entries", () => {
    assert.deepEqual(parseShelfEntries("not json"), []);
    assert.deepEqual(parseShelfEntries("{}"), []);
    assert.deepEqual(parseShelfEntries(JSON.stringify([{ key: "a", verdict: "bogus" }, null])), []);
    assert.deepEqual(parseShelfEntries(null), []);
    const [noHex] = parseShelfEntries(JSON.stringify([{ ...entry(), hex: "data:image/png;base64,AA" }]));
    assert.equal(noHex.hex, undefined);
  });

  it("stores the entries with the time they changed and drops a shelf older than 7 days", () => {
    const storage = memoryStorage();
    const key = shelfStorageKey("1");
    writeShelf(storage, key, [entry()], 1_000);
    const stored = JSON.parse(storage.getItem(key) ?? "null");
    assert.equal(stored.savedAt, 1_000);
    assert.equal(stored.entries.length, 1);
    assert.equal(readShelf(storage, key, 1_000 + SHELF_MAX_AGE_MS).length, 1);
    assert.deepEqual(readShelf(storage, key, 1_000 + SHELF_MAX_AGE_MS + 1), []);
    assert.equal(storage.getItem(key), null, "a stale shelf is removed");
  });

  it("keeps savedAt when the same entries are written again, and moves it when they change", () => {
    const storage = memoryStorage();
    const key = shelfStorageKey("1");
    writeShelf(storage, key, [entry()], 1_000);
    // Opening the page writes back what it read: that alone must not keep a stale shelf alive.
    writeShelf(storage, key, readShelf(storage, key, 5_000), 5_000);
    assert.equal(JSON.parse(storage.getItem(key) ?? "null").savedAt, 1_000);
    writeShelf(storage, key, [entry({ acted: "added" })], 6_000);
    assert.equal(JSON.parse(storage.getItem(key) ?? "null").savedAt, 6_000);
  });

  it("drops the old bare-array format, corrupt records and far-future timestamps", () => {
    const key = shelfStorageKey("1");
    const legacy = memoryStorage({ [key]: serializeShelfEntries([entry()]) });
    assert.deepEqual(readShelf(legacy, key, 1_000), []);
    assert.equal(legacy.getItem(key), null);
    const corrupt = memoryStorage({ [key]: "{" });
    assert.deepEqual(readShelf(corrupt, key, 1_000), []);
    const future = memoryStorage();
    writeShelf(future, key, [entry()], 10 * SHELF_MAX_AGE_MS);
    assert.deepEqual(readShelf(future, key, 1_000), []);
    assert.equal(isShelfExpired(0, SHELF_MAX_AGE_MS), false);
    assert.equal(isShelfExpired(0, SHELF_MAX_AGE_MS + 1), true);
  });

  it("never stores image data or private image URLs", () => {
    const storage = memoryStorage();
    const key = shelfStorageKey("1");
    writeShelf(
      storage,
      key,
      [{ ...entry(), imageUrl: "https://api.example/api/images/v3.abc", dataUrl: "data:image/png;base64,AA" } as ShelfEntry],
      1_000,
    );
    const raw = storage.getItem(key) ?? "";
    assert.ok(!raw.includes("v3.abc") && !raw.includes("data:image"));
  });

  it("writes, removes when empty, and clears every user's shelf", () => {
    const storage = memoryStorage({ other: "keep" });
    const key = shelfStorageKey("1");
    writeShelf(storage, key, [entry()]);
    assert.equal(readShelf(storage, key).length, 1);
    writeShelf(storage, shelfStorageKey("2"), [entry()]);
    writeShelf(storage, shelfStorageKey(null), [entry()]);
    writeShelf(storage, key, []);
    assert.equal(storage.getItem(key), null);
    clearAllShelves(storage);
    assert.deepEqual(Array.from(storage.data.keys()), ["other"]);
  });

  it("survives storage that throws", () => {
    const broken = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("blocked");
      },
    };
    assert.deepEqual(readShelf(broken, "k"), []);
    assert.doesNotThrow(() => writeShelf(broken, "k", [entry()]));
    assert.doesNotThrow(() => clearAllShelves(broken));
    assert.deepEqual(readShelf(null, "k"), []);
  });
});

describe("shelfQuantity (#675)", () => {
  it("counts from the polish as it is now, not from what the shelf remembers", () => {
    assert.equal(shelfQuantity({ status: "owned", quantity: 3 }, "bought_another"), 4);
    assert.equal(shelfQuantity({ status: "owned", quantity: 3 }, "add"), 3, "Add never lowers the count");
  });

  it("starts at one bottle when the user does not own it", () => {
    for (const current of [{}, { status: "wishlist", quantity: 0 }, { status: "archived", quantity: 2 }]) {
      assert.equal(shelfQuantity(current, "add"), 1);
      assert.equal(shelfQuantity(current, "bought_another"), 1);
    }
  });

  it("keeps the bottles of a polish in Destash, which are still in the drawer", () => {
    assert.equal(shelfQuantity({ status: "destash", quantity: 2 }, "add"), 2);
    assert.equal(shelfQuantity({ status: "destash", quantity: 2 }, "bought_another"), 3);
  });
});

describe("taking back a bottle from the shelf (#1039)", () => {
  const CAPTURE = "11111111-1111-4111-8111-111111111111";
  const counted = entry({ key: "a", captureId: CAPTURE, shadeId: "7", verdict: "owned", acted: "bought_another", quantity: 3 });
  const state = (e: ShelfEntry) => ({ ...EMPTY_SHELF, entries: [e] });

  it("offers Undo for the bottle counted last, while the server can take it back", () => {
    assert.deepEqual(shelfQuickActions(counted), ["undo", "bought_another"]);
    assert.deepEqual(shelfQuickActions({ ...counted, acted: undefined }), ["bought_another"]);
    assert.deepEqual(shelfQuickActions({ ...counted, captureId: null }), ["bought_another"]);
    const refused = shelfReducer(state(counted), { type: "undo_refused", key: "a" }).entries[0];
    assert.deepEqual(shelfQuickActions(refused), ["bought_another"]);
    // The next bottle can be taken back again.
    const again = shelfReducer(state(refused), { type: "acted", key: "a", acted: "bought_another", quantity: 4 }).entries[0];
    assert.deepEqual(shelfQuickActions(again), ["undo", "bought_another"]);
  });

  it("names the next save anew after an undo, and after the scan turned out to be another polish", () => {
    const attempt = { id: "z", status: "owned" as const };
    const undone = { type: "undone", captureId: CAPTURE, restored: null, shadeDeleted: false } as const;
    assert.equal(shelfReducer(state({ ...counted, attempt }), undone).entries[0].attempt, undefined);
    const seen = (shadeId: string) =>
      shelfReducer(state({ ...counted, attempt }), { type: "verdict_updated", key: "a", entry: { ...counted, shadeId } }).entries[0].attempt;
    assert.deepEqual([seen("7"), seen("8")], [attempt, undefined]);
    assert.equal(shelfReducer(state({ ...counted, attempt }), { type: "attempt", key: "a" }).entries[0].attempt, undefined);
  });

  it("shows the count that is left, with nothing more to undo", () => {
    const restored = { status: "owned", quantity: 2 };
    const undone = shelfReducer(state(counted), { type: "undone", captureId: CAPTURE, restored, shadeDeleted: false }).entries[0];
    assert.deepEqual([undone.quantity, undone.acted, shelfStatus(undone)], [2, undefined, "owned"]);
    assert.deepEqual(shelfQuickActions(undone), ["bought_another"]);
  });
});

describe("a save made on the manual form", () => {
  const save = { captureId: "c1", shadeId: "9", display: "Zoya — Sooki", status: "owned", quantity: 1 };
  const notFound = entry({ key: "capture:c1", gtin: undefined, shadeId: undefined, display: undefined, verdict: "not_found" });
  const apply = (entries: ShelfEntry[], change: Partial<typeof save> & { gtin?: string } = {}) =>
    shelfReducer({ ...EMPTY_SHELF, entries }, { type: "manual_saved", save: { ...save, ...change } }).entries;

  it("shows on the shelf entry of its scan, which stops offering the manual add", () => {
    const [saved] = apply([notFound]);
    assert.equal(saved.shadeId, "9");
    assert.equal(saved.display, "Zoya — Sooki");
    assert.equal(shelfStatus(saved), "owned");
    assert.deepEqual(shelfQuickActions(saved), ["bought_another"]);
    assert.deepEqual(shelfQuickActions(apply([notFound], { status: "wishlist" })[0]), ["add"]);
  });

  it("is found by barcode too, and leaves every other entry alone", () => {
    const byCode = entry({ verdict: "not_found", captureId: null, shadeId: undefined });
    assert.equal(apply([byCode], { captureId: undefined, gtin: byCode.gtin })[0].acted, "added");
    assert.deepEqual(apply([entry({ key: "gtin:2", gtin: "2", captureId: "c2" }), notFound], { captureId: undefined }), [
      entry({ key: "gtin:2", gtin: "2", captureId: "c2" }),
      notFound,
    ]);
    assert.deepEqual(apply([entry()]), [entry()], "a scan that was matched");
  });

  it("is handed over once", () => {
    const storage = memoryStorage();
    leaveManualSave(storage, save);
    const taken = takeManualSave(storage);
    assert.deepEqual(taken, save);
    assert.deepEqual(manualSaveNotice(save), { text: "Added to your collection", display: "Zoya — Sooki", shadeId: "9" });
    assert.equal(manualSaveNotice({ ...save, alreadyHeld: true, quantity: 3 }).text, "Saved. You have 3 bottles");
    assert.equal(manualSaveNotice({ ...save, alreadyHeld: true, quantity: 1 }).text, "Saved. You have 1 bottle");
    assert.equal(manualSaveNotice({ ...save, alreadyHeld: true, status: "wishlist" }).text, "Saved to your wishlist");
    assert.equal(takeManualSave(storage), null);
    assert.equal(takeManualSave(null), null);
    storage.setItem("swatchwatch.rapid-add.manual-save", "{oops");
    assert.equal(takeManualSave(storage), null);
  });
});
