import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type BackfillJob, type BackfillNotice, createBackfillRunStore } from "./admin-backfill-runs";
import type { BackfillReport } from "./admin-backfills";

const JOB: BackfillJob = { id: "barcodes", title: "Barcodes", path: "p", cursorKey: "afterId", nextKey: "nextAfterId", dryRun: true };
const SETTINGS = { startAfterText: "0", limitText: "50", sourcesText: "A, B", options: { force: true } };
const REQUEST = { mode: "Apply", dryRun: false, from: 0, limit: 50, sources: ["A", "B"], settings: SETTINGS };

/** A store whose batches answer only when the test says so. */
function setup() {
  const bodies: Record<string, unknown>[] = [];
  const pending: { resolve: (report: BackfillReport) => void; reject: (err: unknown) => void }[] = [];
  const notices: BackfillNotice[] = [];
  const cleared: string[] = [];
  const guard: boolean[] = [];
  const store = createBackfillRunStore({
    runBatch: (_path, body) => {
      bodies.push(body);
      return new Promise((resolve, reject) => pending.push({ resolve, reject }));
    },
    readPartial: (err) => (err as { partial?: BackfillReport }).partial ?? null,
    notify: (notice) => notices.push(notice),
    clearNotice: (id) => cleared.push(id),
    setUnloadGuard: (on) => guard.push(on),
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const answer = async (report: BackfillReport) => {
    pending.shift()!.resolve(report);
    await settle();
  };
  const fail = async (err: unknown) => {
    pending.shift()!.reject(err);
    await settle();
  };
  return { store, bodies, notices, cleared, guard, answer, fail };
}

describe("createBackfillRunStore", () => {
  it("keeps running, and keeps the totals, after the tab is left", async () => {
    const { store, bodies, notices, guard, answer } = setup();
    const leave = store.watch();
    void store.start(JOB, REQUEST);
    await answer({ scanned: 2, nextAfterId: 10 });
    leave();
    assert.deepEqual(notices.map((n) => n.kind), ["running"]);
    await answer({ scanned: 3, nextAfterId: 20 });
    assert.equal(bodies.length, 3);
    assert.deepEqual(bodies[2], { afterId: 20, limit: 50, dryRun: false, force: true, sources: ["A", "B"] });
    await answer({ scanned: 1, nextAfterId: null });

    const run = store.get("barcodes");
    assert.equal(run.status, "done");
    assert.equal(run.batches, 3);
    assert.deepEqual(run.totals, { scanned: 6 });
    assert.deepEqual(run.settings, SETTINGS);
    assert.deepEqual(notices.map((n) => n.kind), ["running", "done"]);
    assert.deepEqual(guard, [true, false]);
  });

  it("says nothing while the tab is there, and clears the running notice on return", async () => {
    const { store, notices, cleared, answer } = setup();
    const leave = store.watch();
    void store.start(JOB, REQUEST);
    leave();
    store.watch();
    assert.deepEqual(cleared, ["barcodes"]);
    await answer({ nextAfterId: null });
    assert.deepEqual(notices.map((n) => n.kind), ["running"]);
  });

  it("stops after the current batch and resumes from the cursor with the totals", async () => {
    const { store, bodies, answer } = setup();
    store.watch();
    void store.start(JOB, REQUEST);
    store.requestStop("barcodes");
    assert.equal(store.get("barcodes").stopping, true);
    await answer({ scanned: 2, nextAfterId: 10 });
    assert.equal(store.get("barcodes").status, "stopped");
    assert.equal(store.get("barcodes").cursor, 10);
    void store.start(JOB, { ...REQUEST, from: 10, resume: true });
    await answer({ scanned: 2, nextAfterId: null });
    assert.equal(bodies[1].afterId, 10);
    assert.deepEqual(store.get("barcodes").totals, { scanned: 4 });
    assert.equal(store.get("barcodes").batches, 2);
  });

  it("resumes with the options the run was started with, whatever the form says now (#913)", async () => {
    const { store, bodies, fail } = setup();
    store.watch();
    const pairs: [number, number][] = [[5, 8378]];
    void store.start(JOB, { ...REQUEST, pairs });
    await fail(new Error("restarted"));
    const cleared = { startAfterText: "0", limitText: "20", sourcesText: "", pairsText: "", options: { force: false } };
    void store.start(JOB, { ...REQUEST, mode: "Dry run", dryRun: true, limit: 20, sources: null, pairs: null, settings: cleared, resume: true });
    assert.deepEqual(bodies[1], { ...bodies[0], limit: 20 });
    assert.equal(store.get("barcodes").dryRun, false);
    assert.deepEqual(store.get("barcodes").settings, { ...SETTINGS, limitText: "20" });
  });

  it("reports a failed batch while away, folding in its partial result", async () => {
    const { store, notices, guard, fail } = setup();
    void store.start(JOB, REQUEST);
    await fail(Object.assign(new Error("source enabled"), { partial: { scanned: 4, nextAfterId: 7 } }));
    const run = store.get("barcodes");
    assert.equal(run.status, "failed");
    assert.equal(run.cursor, 7);
    assert.deepEqual(run.totals, { scanned: 4 });
    assert.equal(notices[0].kind, "failed");
    assert.match(notices[0].description, /source enabled.*Resume after 7/);
    assert.deepEqual(guard, [true, false]);
  });

  it("never starts a job twice, and keeps the unload guard until every run ends", async () => {
    const { store, bodies, guard, answer } = setup();
    store.watch();
    void store.start(JOB, REQUEST);
    void store.start(JOB, REQUEST);
    void store.start({ ...JOB, id: "other" }, REQUEST);
    assert.equal(bodies.length, 2);
    await answer({ nextAfterId: null });
    assert.equal(guard.at(-1), true);
    await answer({ nextAfterId: null });
    assert.equal(guard.at(-1), false);
  });
});
