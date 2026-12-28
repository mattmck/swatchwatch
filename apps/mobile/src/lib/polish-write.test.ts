import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish, PolishStatus } from "swatchwatch-shared";
import { createPolishWrites } from "./polish-write";

const lost = () => Promise.reject(Object.assign(new Error("lost"), { status: 0 }));

/** A collection with one polish; `answer` decides what happens to an answer on its way back. */
function collection(status: PolishStatus | null, quantity: number, answer: { write?: () => Promise<never>; read?: (nth: number) => Promise<never> | undefined } = {}) {
  const store = { status, quantity };
  const sent: unknown[] = [];
  let reads = 0;
  const now = () => ({ id: "7", name: "Coral", brand: "B", ...store }) as Polish;
  const change = createPolishWrites({
    read: async () => answer.read?.(++reads) ?? now(),
    write: async (_id, patch) => {
      sent.push(patch);
      await Promise.resolve();
      Object.assign(store, patch);
      return answer.write ? answer.write() : now();
    },
    remove: async () => {
      sent.push("remove");
      store.status = null;
      if (answer.write) return answer.write();
    },
    session: () => () => true,
  });
  return { store, sent, change };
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
    assert.equal((await change("7", () => ({ kind: "remove", confirmed: false }))).polish.status, null);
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
});
