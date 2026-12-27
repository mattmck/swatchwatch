import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CaptureStatusResponse } from "swatchwatch-shared";
import {
  clearStoredScans,
  hasStoredScan,
  planResume,
  planStoredScan,
  readStoredScan,
  RESUME_COPY,
  SCAN_MAX_AGE_MS,
  scanStorageKey,
  writeStoredScan,
  type ScanStore,
  type StoredScan,
} from "./rapid-add-resume";
import { clearAllShelves, EMPTY_SHELF, shelfReducer, type ShelfEntry } from "./rapid-add-shelf";

function memoryStore(): ScanStore {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    key: (i) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}
const scan: StoredScan = { captureId: "c1", photos: ["front"], skipped: [], barcode: null, readSoFar: null, savedAt: 1_000 };
const open: CaptureStatusResponse = {
  captureId: "c1",
  status: "processing",
  nextFrame: { surface: "bottom", frameType: "label", prompt: "Now the bottom", reason: "need_name", optional: false },
  photographed: ["front"],
  skipped: [],
};

describe("stored scan", () => {
  it("is kept per user, without pictures, and cleared with the shelf on sign-out", () => {
    const store = memoryStore();
    writeStoredScan(store, scanStorageKey("1"), scan);
    assert.deepEqual(readStoredScan(store, scanStorageKey("1")), scan);
    assert.equal(readStoredScan(store, scanStorageKey("2")), null);
    assert.equal(hasStoredScan(store), true);
    clearAllShelves(store as Storage);
    assert.equal(hasStoredScan(store), false);
    writeStoredScan(store, scanStorageKey(null), scan);
    clearStoredScans(store);
    assert.equal(hasStoredScan(store), false);
  });

  it("reads junk as nothing", () => {
    const store = memoryStore();
    for (const junk of ["", "{", "[]", '{"captureId":"c1"}']) {
      store.setItem(scanStorageKey("1"), junk);
      assert.equal(readStoredScan(store, scanStorageKey("1")), null, junk);
    }
  });

  it("asks the server only about a recent scan it knows", () => {
    assert.deepEqual(planStoredScan(scan, scan.savedAt + 60_000), { ask: true });
    assert.deepEqual(planStoredScan(scan, scan.savedAt + SCAN_MAX_AGE_MS + 1), { ask: false, text: RESUME_COPY.tooOld });
    assert.deepEqual(planStoredScan(scan, scan.savedAt + 3 * 24 * 3600_000), { ask: false, text: null });
    assert.deepEqual(planStoredScan({ ...scan, captureId: null }, scan.savedAt), { ask: false, text: RESUME_COPY.gone });
  });
});

describe("planResume", () => {
  it("restores an open scan, also one that was dismissed by leaving the page", () => {
    for (const status of [open, { ...open, outcome: "dismissed" as const }]) {
      assert.deepEqual(planResume(scan, status, false), { kind: "restore", status, photos: ["front"], text: RESUME_COPY.resumed });
    }
  });
  it("waits for a photo that may still be read, then says it is missing", () => {
    const sent = { ...scan, photos: ["front" as const, "bottom" as const] };
    assert.deepEqual(planResume(sent, open, false), { kind: "wait" });
    const plan = planResume(sent, open, true);
    assert.equal(plan.kind === "restore" && plan.text, RESUME_COPY.photoLost);
  });
  it("drops a scan that was saved or is over", () => {
    assert.deepEqual(planResume(scan, { ...open, outcome: "added" }, false), { kind: "drop", text: RESUME_COPY.saved });
    assert.deepEqual(planResume(scan, { ...open, status: "cancelled" }, false), { kind: "drop", text: RESUME_COPY.gone });
    assert.deepEqual(planResume(scan, { ...open, nextFrame: undefined }, false), { kind: "drop", text: RESUME_COPY.gone });
  });
});

describe("the shelf after an undo or a resumed scan", () => {
  const entry: ShelfEntry = {
    key: "capture:c1", captureId: "c1", verdict: "new", display: "Tiny Brand — Night Sky", shadeId: "9", acted: "added", quantity: 1,
    firstScannedAt: 1, lastScannedAt: 1, scanCount: 1,
  };
  const shelf = { ...EMPTY_SHELF, entries: [entry] };
  it("offers the bottle again", () => {
    const [after] = shelfReducer(shelf, { type: "undone", captureId: "c1", restored: null, shadeDeleted: false }).entries;
    assert.equal(after.acted, undefined);
    assert.equal(after.shadeId, "9");
    assert.equal(shelfReducer(shelf, { type: "undone", captureId: "c1", restored: { status: "wishlist", quantity: 0 }, shadeDeleted: false }).entries[0].verdict, "wishlist");
    const owned = shelfReducer(shelf, { type: "undone", captureId: "c1", restored: { status: "owned", quantity: 2 }, shadeDeleted: false }).entries[0];
    assert.deepEqual([owned.verdict, owned.quantity, owned.acted], ["owned", 2, undefined]);
  });
  it("leaves a deleted shade to be added by hand, with its name", () => {
    const [after] = shelfReducer(shelf, { type: "undone", captureId: "c1", restored: null, shadeDeleted: true }).entries;
    assert.deepEqual([after.verdict, after.shadeId, after.brand, after.shadeName], ["not_found", undefined, "Tiny Brand", "Night Sky"]);
  });
  it("does not call the same scan a second look", () => {
    const after = shelfReducer(shelf, { type: "scanned", entry: { ...entry, acted: undefined, lastScannedAt: 2 } });
    assert.equal(after.repeatKey, null);
    assert.equal(after.entries[0].scanCount, 1);
  });
});
