import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish, PolishStatus } from "swatchwatch-shared";
import { createPolishWrites, type PolishWriteApi } from "./polish-write";
import { createStatusChange, keepShownExtras } from "./status-change";

const statusChange = (api: PolishWriteApi) => createStatusChange(createPolishWrites(api), api.session);

const polish = (status: PolishStatus | null, extra: Partial<Polish> = {}): Polish =>
  ({ id: "7", name: "Coral", brand: "B", status, quantity: status === "owned" ? 2 : 0, ...extra }) as Polish;

/** A collection with one polish, and what was sent to it. */
function collection(status: PolishStatus | null, options: { write?: (sent: unknown) => Promise<never>; session?: () => boolean } = {}) {
  const sent: unknown[] = [];
  const store = { status, quantity: status === "owned" ? 2 : 0 };
  const change = statusChange({
    read: async () => polish(store.status, { quantity: store.quantity }),
    write: async (_id, { expected, ...patch }) => {
      assert.deepEqual(expected, store.status ? { status: store.status, quantity: store.quantity } : { status: null });
      sent.push(patch);
      if (options.write) return options.write(patch);
      Object.assign(store, patch);
      return polish(store.status, { quantity: store.quantity });
    },
    session: () => options.session ?? (() => true),
    remove: async () => assert.fail("a status change removes nothing"),
  });
  return { sent, store, change };
}
const add = async () => "add" as const;

describe("changeStatus", () => {
  it("moves a polish that is what the row says", async () => {
    const { change, sent } = collection(null);
    const result = await change(polish(null), "owned", add);
    assert.equal(result.kind === "done" && result.polish.status, "owned");
    assert.deepEqual(sent, [{ status: "owned", quantity: 1 }]);
  });

  it("never moves an owned bottle to the wishlist from a row that did not know it was owned", async () => {
    const { change, sent, store } = collection("owned");
    const result = await change(polish(null), "wishlist", add);
    assert.deepEqual(sent, []);
    assert.equal(store.status, "owned");
    assert.equal(result.kind, "outdated");
    assert.equal(result.kind === "outdated" && result.message, "Coral is already in your collection, so nothing was changed.");
  });

  it("does not send what is already so, and keeps the bottles that are there", async () => {
    const { change, sent, store } = collection("owned");
    const result = await change(polish(null), "owned", add);
    assert.equal(result.kind, "done");
    assert.deepEqual(sent, []);
    assert.equal(store.quantity, 2);
  });

  it("written, but the answer was lost and another device counted on from it: shows how many there are", async () => {
    const { change, store } = collection(null, {
      write: async () => {
        Object.assign(store, { status: "owned", quantity: 4 });
        throw Object.assign(new Error("lost"), { status: 0 });
      },
    });
    const result = await change(polish(null), "owned", add);
    assert.deepEqual([result.kind, result.kind === "outdated" && result.polish.quantity, result.kind === "outdated" && result.message], [
      "outdated",
      4,
      "This changed somewhere else. Check the count.",
    ]);
  });

  it("sees a change made while the question was open", async () => {
    const { change, sent, store } = collection(null);
    const result = await change(polish(null), "wishlist", async () => {
      store.status = "owned";
      return "add";
    });
    assert.equal(result.kind, "outdated");
    assert.deepEqual(sent, []);
  });

  it("cancel sends nothing, and 'wishlist instead' goes to the wishlist", async () => {
    const { change, sent } = collection(null);
    assert.equal((await change(polish(null), "owned", async () => "cancel")).kind, "cancelled");
    assert.deepEqual(sent, []);
    await change(polish(null), "owned", async () => "wishlist");
    assert.deepEqual(sent, [{ status: "wishlist" }]);
  });

  it("a polish that cannot be read is not written", async () => {
    const sent: unknown[] = [];
    const change = statusChange({
      read: () => Promise.reject(new Error("offline")),
      write: async (_id, patch) => (sent.push(patch), polish("owned")),
      remove: async () => assert.fail("a status change removes nothing"),
      session: () => () => true,
    });
    await assert.rejects(change(polish(null), "owned", add), /offline/);
    assert.deepEqual(sent, []);
  });

  it("someone else signed in while it was read: their collection is not written to", async () => {
    const { change, sent } = collection(null, { session: () => false });
    await assert.rejects(change(polish(null), "owned", add), /signed out/);
    assert.deepEqual(sent, []);
  });

  it("a write whose answer was lost is looked up: done when it went through, failed when not", async () => {
    const lost = () => Promise.reject(Object.assign(new Error("lost"), { status: 0 }));
    const through = collection(null, { write: () => (Object.assign(through.store, { status: "owned", quantity: 1 }), lost()) });
    assert.equal((await through.change(polish(null), "owned", add)).kind, "done");
    const failed = collection(null, { write: lost });
    await assert.rejects(failed.change(polish(null), "owned", add), /lost/);
  });
});

describe("keepShownExtras", () => {
  it("keeps the store link the answer to a write leaves out", () => {
    const next = keepShownExtras(polish("wishlist"), polish(null, { buyUrl: "https://a.test", buyPrice: 9 }));
    assert.deepEqual([next.status, next.buyUrl, next.buyPrice], ["wishlist", "https://a.test", 9]);
  });
});
