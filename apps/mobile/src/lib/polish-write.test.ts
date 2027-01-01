import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish, PolishDeleteRequest, PolishExpectation, PolishStatus, PolishUpdateRequest } from "swatchwatch-shared";
import { outcomeUnknown } from "./collection-writes";
import { createPolishWrites } from "./polish-write";

const lost = () => Promise.reject(Object.assign(new Error("lost"), { status: 0 }));

/**
 * A collection with one polish, which refuses a write that is not made from what is there. `answer` decides what
 * happens to an answer on its way back; `meanwhile` is what another device writes right before each write arrives.
 */
function collection(
  status: PolishStatus | null,
  quantity: number,
  { meanwhile = [], ...answer }: { write?: () => Promise<never>; read?: (nth: number) => Promise<never> | undefined; meanwhile?: { status?: PolishStatus | null; quantity?: number }[] } = {},
) {
  const store = { status, quantity, updatedAt: "v0" };
  const sent: (PolishUpdateRequest | PolishDeleteRequest)[] = [];
  const elsewhere = [...meanwhile];
  let reads = 0;
  const now = () => ({ id: "7", name: "Coral", brand: "B", ...store }) as Polish;
  const save = (next: object) => Object.assign(store, next, { updatedAt: `v${Number(store.updatedAt.slice(1)) + 1}` });
  const receive = (request: { expected?: PolishExpectation }) => {
    sent.push(request);
    const next = elsewhere.shift();
    if (next) save(next);
    const { expected } = request;
    if (expected && (expected.status !== store.status || (store.status && (expected.quantity !== store.quantity || expected.updatedAt !== store.updatedAt)))) {
      throw Object.assign(new Error("changed"), { status: 409, body: { code: "polish_changed", polish: now() } });
    }
  };
  const change = createPolishWrites({
    read: async () => {
      reads += 1;
      return answer.read?.(reads) ?? now();
    },
    write: async (_id, { expected, ...patch }) => {
      receive({ ...patch, expected });
      await Promise.resolve();
      save(patch);
      return answer.write ? answer.write() : now();
    },
    remove: async (_id, request) => {
      receive(request);
      save({ status: null });
      return answer.write ? answer.write() : { message: "", id: "7", polish: now() };
    },
    session: () => () => true,
  });
  return { store, sent, change, reads: () => reads };
}
const another = (now: Polish) => ({ kind: "write", patch: { status: "owned", quantity: (now.quantity ?? 0) + 1 } }) as const;

describe("changePolish", () => {
  it("two taps at once are two bottles: the second counts from what the first wrote", async () => {
    const { change, store } = collection("owned", 1);
    await Promise.all([change("7", another), change("7", another)]);
    assert.equal(store.quantity, 3);
  });

  it("a change that failed does not hold up the next one", async () => {
    let first = true;
    const { change, store } = collection("owned", 1, { read: () => (first ? ((first = false), lost()) : undefined) });
    const [one, two] = await Promise.allSettled([change("7", another), change("7", another)]);
    assert.deepEqual([one.status, two.status, store.quantity], ["rejected", "fulfilled", 2]);
  });

  it("a count whose answer was lost is looked up", async () => {
    const { change, sent } = collection("owned", 1, { write: lost });
    const { polish, wrote } = await change("7", another);
    assert.deepEqual([polish.quantity, wrote, sent.length], [2, true, 1]);
  });

  it("a removal whose answer was lost is looked up", async () => {
    const { change } = collection("wishlist", 0, { write: lost });
    assert.equal((await change("7", () => ({ kind: "off-wishlist", confirmed: false }))).polish.status, null);
  });

  it("takes a polish off every list, with nothing of it left, and only while it is as it was read", async () => {
    const remove = () => ({ kind: "remove" }) as const;
    const { change, sent } = collection("owned", 1);
    const { polish, before } = await change("7", remove);
    assert.deepEqual([polish.status, polish.quantity, before.status, before.quantity], [null, 0, "owned", 1]);
    assert.deepEqual(sent, [{ expected: { status: "owned", quantity: 1, updatedAt: "v0" } }]);
    const changed = collection("owned", 1, { meanwhile: [{ quantity: 2 }] });
    const result = await changed.change("7", (now) => (now.quantity === 1 ? remove() : { kind: "nothing" }));
    assert.deepEqual([result.wrote, result.polish.quantity, changed.store.status], [false, 2, "owned"]);
  });

  it("a plain removal whose answer was lost is looked up", async () => {
    const { change } = collection("owned", 1, { write: lost });
    assert.equal((await change("7", () => ({ kind: "remove" }))).polish.status, null);
  });

  /** The request never got there; another device rated the polish meanwhile. */
  const unsent = (change: Partial<Polish>, now: Partial<Polish> = {}) => {
    const row = { id: "7", name: "Coral", brand: "B", status: "owned", quantity: 2, updatedAt: "v0", ...now } as Polish;
    let reads = 0;
    return createPolishWrites({
      read: async () => (++reads === 1 ? row : { ...row, ...change, updatedAt: "v1" }),
      write: lost,
      remove: lost,
      session: () => () => true,
    });
  };

  it("notes, a rating or a price that never got there are not saved because another device wrote something else", async () => {
    for (const patch of [{ notes: "two coats" }, { rating: 4 }, { purchasePrice: 9.5, purchaseCurrency: "USD" }]) {
      await assert.rejects(unsent({ rating: 2 })("7", () => ({ kind: "write", patch })), /lost/, Object.keys(patch).join());
    }
  });

  it("an edit says itself what it needs to find", async () => {
    const plan = { kind: "write", patch: { notes: "two coats" }, landed: (now: Polish) => now.notes === "two coats" } as const;
    assert.equal((await unsent({ notes: "two coats" })("7", () => plan)).wrote, true);
    await assert.rejects(unsent({ rating: 2 })("7", () => plan), /lost/);
    await assert.rejects(unsent({ updatedAt: "v0" }, { notes: "two coats" })("7", () => ({ ...plan, landed: () => false })), /lost/);
  });

  it("a tried date whose answer was lost is looked up", async () => {
    const plan = { kind: "write", patch: { triedAt: "2026-12-01" } } as const;
    assert.equal((await unsent({ triedAt: "2026-12-01T00:00:00.000Z" })("7", () => plan)).wrote, true);
  });

  it("a count that is another one than was sent: says so, with the polish as it is", async () => {
    await assert.rejects(unsent({ status: "owned", quantity: 4 }, { status: "destash" })("7", another), (error: Error & { current?: Polish }) => {
      assert.equal(error.message, "This changed somewhere else. Check the count.");
      assert.equal(error.current?.quantity, 4);
      return outcomeUnknown(error) === false;
    });
  });

  it("fails when looking does not work either", async () => {
    const { change } = collection("owned", 1, { write: lost, read: (nth) => (nth === 2 ? lost() : undefined) });
    await assert.rejects(change("7", another), /lost/);
  });

  it("nothing to send is no failure, and says what is there", async () => {
    const { change, sent } = collection("owned", 4);
    assert.deepEqual(await change("7", () => ({ kind: "nothing" })).then(({ polish, wrote }) => [polish.quantity, wrote]), [4, false]);
    assert.deepEqual(sent, []);
  });

  it("sends what it was decided from as the condition", async () => {
    const { change, sent } = collection("owned", 2);
    await change("7", another);
    assert.deepEqual(sent, [{ status: "owned", quantity: 3, expected: { status: "owned", quantity: 2, updatedAt: "v0" } }]);
    const none = collection(null, 0);
    await none.change("7", () => ({ kind: "write", patch: { status: "wishlist" } }));
    assert.deepEqual(none.sent[0].expected, { status: null }, "on no list, there is nothing else to compare");
  });

  it("changed between the read and the write: counts on from the answer, without reading again", async () => {
    const { change, sent, store, reads } = collection("owned", 1, { meanwhile: [{ quantity: 4 }] });
    const { polish, wrote } = await change("7", another);
    assert.deepEqual([polish.quantity, wrote, store.quantity, sent.length, reads()], [5, true, 5, 2, 1]);
  });

  it("the change that makes no sense any more is not sent again", async () => {
    const { change, sent, store } = collection(null, 0, { meanwhile: [{ status: "owned", quantity: 2 }] });
    const { polish, wrote } = await change("7", (now) => (now.status ? { kind: "nothing" } : { kind: "write", patch: { status: "wishlist" } }));
    assert.deepEqual([polish.status, polish.quantity, wrote, store.status, sent.length], ["owned", 2, false, "owned", 1]);
  });

  it("gives up after three tries, says so, and that is no lost answer", async () => {
    const { change, sent, store } = collection("owned", 1, { meanwhile: [{ quantity: 2 }, { quantity: 3 }, { quantity: 4 }, { quantity: 5 }] });
    await assert.rejects(change("7", another), (error: Error & { status?: number }) => {
      assert.match(error.message, /Coral is being changed somewhere else, so nothing was changed here\. Try again\./);
      return outcomeUnknown(error) === false;
    });
    assert.deepEqual([sent.length, store.quantity], [3, 4]);
  });

  it("someone else signed in while the first try was refused: nothing more is sent", async () => {
    let signedIn = true;
    let sent = 0;
    const row = { id: "7", name: "Coral", status: "owned", quantity: 1 } as Polish;
    const change = createPolishWrites({
      read: async () => row,
      write: async () => {
        sent += 1;
        signedIn = false;
        throw Object.assign(new Error("changed"), { status: 409, body: { code: "polish_changed", polish: { ...row, quantity: 3 } } });
      },
      remove: async () => assert.fail("nothing to remove"),
      session: () => () => signedIn,
    });
    await assert.rejects(change("7", another), /signed out/);
    assert.equal(sent, 1);
  });
});
