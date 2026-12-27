import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish, PolishStatus } from "swatchwatch-shared";
import { createRowChanges } from "./row-changes";

const polish = (id: string, status: PolishStatus | null) => ({ id, status }) as Polish;

function list() {
  let rows: Polish[] = [polish("1", null), polish("2", null)];
  const changes = createRowChanges((id, next) => (rows = rows.map((row) => (row.id === id ? next : row))));
  const ask = () => {
    let answer!: (rows: Polish[]) => void;
    const done = changes.load(new Promise<Polish[]>((resolve) => (answer = resolve)), (next) => void (rows = next));
    return { arrive: async (next: Polish[]) => (answer(next), done) };
  };
  return { changes, ask, statuses: () => rows.map((row) => row.status) };
}

describe("an answer that is older than a row", () => {
  it("keeps what changed since it was asked for, and takes the rest", async () => {
    const { changes, ask, statuses } = list();
    const slow = ask();
    changes.replace("1", polish("1", "owned"));
    await slow.arrive([polish("1", null), polish("2", "wishlist")]);
    assert.deepEqual(statuses(), ["owned", "wishlist"]);
  });

  it("a change from before the question does not cover the answer", async () => {
    const { changes, ask, statuses } = list();
    changes.replace("1", polish("1", "owned"));
    await ask().arrive([polish("1", "archived"), polish("2", null)]);
    assert.deepEqual(statuses(), ["archived", null]);
  });

  it("each of two open requests gets it, and the last change wins", async () => {
    const { changes, ask, statuses } = list();
    const [first, second] = [ask(), ask()];
    changes.replace("1", polish("1", "wishlist"));
    changes.replace("1", polish("1", "owned"));
    for (const request of [second, first]) {
      await request.arrive([polish("1", null), polish("2", null)]);
      assert.deepEqual(statuses(), ["owned", null]);
    }
  });

  it("a request that was superseded puts nothing back over the newer answer", async () => {
    const { changes, ask, statuses } = list();
    let answer!: () => void;
    const old = changes.load(new Promise<void>((resolve) => (answer = resolve)), () => false);
    changes.replace("1", polish("1", "wishlist"));
    await ask().arrive([polish("1", "owned"), polish("2", null)]);
    answer();
    await old;
    assert.deepEqual(statuses(), ["owned", null]);
  });

  it("a failed request fails, and changes nothing", async () => {
    const { changes, statuses } = list();
    await assert.rejects(changes.load(Promise.reject(new Error("offline")), () => assert.fail("shown")), /offline/);
    assert.deepEqual(statuses(), [null, null]);
  });
});
