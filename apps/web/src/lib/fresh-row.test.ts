import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish } from "swatchwatch-shared";
import { collectionActionRequest } from "./collection-actions";
import { changedElsewhereMessage, changeFreshPolish, PolishChangedError } from "./fresh-row";
import { quantityChangeUpdate } from "./inventory-status";

const polish = (overrides: Partial<Polish>): Polish => ({
  id: "7",
  shadeId: "7",
  userId: "1",
  brand: "OPI",
  name: "Big Apple Red",
  color: "",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

/** An API that holds one polish and writes down what it is told to do. */
function server(row: Polish, photo = false) {
  const writes: string[] = [];
  return {
    writes,
    api: {
      getPolish: async () => row,
      updatePolish: async (_id: string | number, body: object) => {
        writes.push(`PUT ${JSON.stringify(body)}`);
        return { ...row, ...body } as Polish;
      },
      deletePolish: async () => {
        writes.push("DELETE");
        return { message: "", id: 7 };
      },
      getNailPhoto: async () => ({ photo: photo ? ({} as never) : null }),
    },
  };
}
const LISTED = polish({ status: null, quantity: undefined });
const wish = (now: Polish) => collectionActionRequest(now, { kind: "set-status", status: "wishlist" });
const add = (now: Polish) => collectionActionRequest(now, { kind: "set-status", status: "owned" });

describe("changeFreshPolish", () => {
  it("never moves a polish that was added meanwhile to the wishlist, nor resets its bottles", async () => {
    const owned = polish({ status: "owned", quantity: 3 });
    for (const request of [wish, add]) {
      const { api, writes } = server(owned);
      await assert.rejects(changeFreshPolish(LISTED, request, { api }), (err: unknown) => {
        assert.ok(err instanceof PolishChangedError);
        assert.equal(err.current, owned);
        return true;
      });
      assert.deepEqual(writes, []);
    }
  });

  it("never deletes a wishlist polish that was bought meanwhile", async () => {
    const { api, writes } = server(polish({ status: "owned", quantity: 1 }));
    const unwish = (now: Polish) => collectionActionRequest(now, { kind: "remove-from-wishlist" });
    await assert.rejects(changeFreshPolish(polish({ status: "wishlist" }), unwish, { api }), PolishChangedError);
    assert.deepEqual(writes, []);
  });

  it("writes when nothing changed, a missing status being the same as none", async () => {
    const { api, writes } = server(polish({ quantity: undefined }));
    assert.equal((await changeFreshPolish(LISTED, add, { api })).status, "owned");
    assert.deepEqual(writes, ['PUT {"status":"owned","quantity":1}']);
  });

  it("counts bottles from the number there is, not the number shown", async () => {
    const { api, writes } = server(polish({ status: "owned", quantity: 4 }));
    const more = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, 1) });
    await changeFreshPolish(polish({ status: "owned", quantity: 1 }), more, { api });
    assert.deepEqual(writes, ['PUT {"quantity":5,"status":"owned"}']);
  });

  it("runs changes of one polish one after another, each from what the last one wrote", async () => {
    let row = polish({ status: null, quantity: undefined });
    const log: string[] = [];
    const api = {
      getPolish: async () => {
        log.push(`read ${row.quantity ?? 0}`);
        return row;
      },
      updatePolish: async (_id: string | number, body: object) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        row = { ...row, ...body };
        log.push(`wrote ${row.quantity}`);
        return row;
      },
      deletePolish: async () => ({ message: "", id: 7 }),
      getNailPhoto: async () => ({ photo: null }),
    };
    const more = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, 1) });
    const shown = polish({ status: "owned", quantity: 1 });
    const results = await Promise.all([
      changeFreshPolish(LISTED, add, { api }),
      // Tapped on the row as it looked after the add, before the add was saved.
      changeFreshPolish(shown, more, { api }),
      changeFreshPolish(shown, more, { api }),
    ]);
    assert.deepEqual(results.map(({ quantity }) => quantity), [1, 2, 3]);
    assert.deepEqual(log, ["read 0", "wrote 1", "read 1", "wrote 2", "read 2", "wrote 3"]);
  });

  it("does not hold up a change after one that failed, nor another polish", async () => {
    const failing = server(polish({ status: "owned", quantity: 1 }));
    const down = { ...failing.api, getPolish: () => Promise.reject(new Error("offline")) };
    const more = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, 1) });
    const owned = polish({ status: "owned", quantity: 1 });
    const failed = changeFreshPolish(owned, more, { api: down });
    const next = changeFreshPolish(owned, more, { api: failing.api });
    await assert.rejects(failed, /offline/);
    assert.equal((await next).quantity, 2);
    const never = { ...failing.api, getPolish: () => new Promise<Polish>(() => {}) };
    void changeFreshPolish(polish({ id: "stuck", status: "owned" }), more, { api: never });
    assert.equal((await changeFreshPolish(owned, more, { api: failing.api })).quantity, 2);
  });

  it("undoes an add only while nothing was added to the polish since", async () => {
    const added = polish({ status: "owned", quantity: 1, inventoryItemId: "70" });
    const undo = ({ api }: ReturnType<typeof server>) =>
      changeFreshPolish(added, () => ({ method: "delete" }), { api, untouched: true });
    const since = [
      server({ ...added, quantity: 2 }),
      server({ ...added, notes: "from Angela", updatedAt: "2026-01-01T00:00:05.000Z" }),
      server(added, true),
    ];
    for (const changed of since) {
      await assert.rejects(undo(changed), PolishChangedError);
      assert.deepEqual(changed.writes, []);
    }
    const same = server(added);
    await undo(same);
    assert.deepEqual(same.writes, ["DELETE"]);
  });

  it("gives back a catalog row after a delete", async () => {
    const { api, writes } = server(polish({ status: "wishlist", quantity: 0 }));
    const row = await changeFreshPolish(polish({ status: "wishlist" }), () => ({ method: "delete" }), { api });
    assert.deepEqual([row.status, writes], [null, ["DELETE"]]);
  });
});

describe("changedElsewhereMessage", () => {
  it("says how the polish is now, and that nothing was done", () => {
    assert.deepEqual(changedElsewhereMessage(polish({ status: "owned" })), {
      title: "OPI Big Apple Red is already in your collection",
      description: "It was changed somewhere else, so nothing was changed here.",
    });
    assert.match(changedElsewhereMessage(polish({ status: null })).title, /no longer in your collection or on your wishlist$/);
  });
});
