import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Polish, PolishUpdateRequest } from "swatchwatch-shared";
import { ApiError } from "./api";
import { collectionActionRequest } from "./collection-actions";
import { changedElsewhereMessage, changeFreshPolish, offWishlistMessage, PolishChangedError } from "./fresh-row";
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
      // Without the condition, which is always there and tested by itself.
      updatePolish: async (_id: string | number, { expected, ...body }: PolishUpdateRequest) => {
        assert.equal(expected?.status, row.status ?? null);
        writes.push(`PUT ${JSON.stringify(body)}`);
        return { ...row, ...body } as Polish;
      },
      deletePolish: async (_id: string | number, how: object = {}) => {
        writes.push(`DELETE ${JSON.stringify(how)}`);
        return { message: "", id: "70" };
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
      deletePolish: async () => ({ message: "", id: "70" }),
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
    const expected = { status: "owned", quantity: 1, updatedAt: added.updatedAt };
    assert.deepEqual(same.writes, [`DELETE ${JSON.stringify({ offWishlist: false, expected })}`]);
  });

  it("switches the ♡ off without deleting what the user wrote, and shows what the API made of it", async () => {
    const wished = polish({ status: "wishlist", quantity: 0, notes: "Wedding polish" });
    const unwish = (now: Polish) => collectionActionRequest(now, { kind: "remove-from-wishlist" });
    const { api, writes } = server(wished);
    assert.equal((await changeFreshPolish(wished, unwish, { api })).status, null, "a catalog row when the API says no more");
    const expected = { status: "wishlist", quantity: 0, updatedAt: wished.updatedAt };
    assert.deepEqual(writes, [`DELETE ${JSON.stringify({ offWishlist: true, expected })}`]);
    const kept = { ...wished, status: "archived" as const };
    const keeps = { ...api, deletePolish: async () => ({ message: "", id: "70", polish: kept }) };
    const now = await changeFreshPolish(wished, unwish, { api: keeps });
    assert.equal(now, kept);
    assert.deepEqual(offWishlistMessage(now), {
      title: "Back in your archive",
      description: "OPI Big Apple Red is off your wishlist, with everything on it.",
    });
    assert.equal(offWishlistMessage(polish({ status: "owned", quantity: 3 }))?.title, "Back in your collection, 3 bottles");
    assert.equal(offWishlistMessage(polish({ status: "destash", quantity: 1 }))?.title, "Back in Destash, 1 bottle");
    assert.equal(offWishlistMessage(polish({ status: null })), null);
  });

  it("asks before the ♡ takes what the user wrote, names it, and leaves the polish alone on a no", async () => {
    const wished = polish({ status: "wishlist", quantity: 0, notes: "for spring" });
    const unwish = (now: Polish) => collectionActionRequest(now, { kind: "remove-from-wishlist" });
    const sent: object[] = [];
    const { api } = server(wished);
    const guarded = {
      ...api,
      deletePolish: async (_id: string | number, how: { confirmed?: boolean } = {}) => {
        sent.push(how);
        if (!how.confirmed) throw new ApiError(409, "no", { code: "polish_has_details", details: ["notes", "photo"] });
        return { message: "", id: "70" };
      },
    };
    const asked: unknown[] = [];
    const answer = (yes: boolean) => async (_polish: unknown, details: readonly string[]) => {
      asked.push(details);
      return yes;
    };
    assert.equal(await changeFreshPolish(wished, unwish, { api: guarded, ask: answer(false) }), wished);
    assert.equal(sent.length, 1);
    assert.equal((await changeFreshPolish(wished, unwish, { api: guarded, ask: answer(true) })).status, null);
    assert.deepEqual(asked, [["notes", "photo"], ["notes", "photo"]]);
    const expected = { status: "wishlist", quantity: 0, updatedAt: wished.updatedAt };
    assert.deepEqual(sent.at(-1), { offWishlist: true, confirmed: true, expected });
  });

  it("removes a wishlist polish for good only when the user was asked", async () => {
    const wished = polish({ status: "wishlist", quantity: 0 });
    const { api, writes } = server(wished);
    await changeFreshPolish(wished, () => ({ method: "delete", confirmed: true }), { api });
    assert.match(writes[0], /^DELETE \{"confirmed":true,"expected"/);
  });
});

/** An API with one row that another device can change between the read and the write. */
function racing(first: Polish, meanwhile: (Partial<Polish> | null)[]) {
  let row = first;
  const sent: PolishUpdateRequest[] = [];
  const refuse = () => new ApiError(409, "changed", { code: "polish_changed", polish: row });
  return {
    sent,
    row: () => row,
    api: {
      getPolish: async () => row,
      updatePolish: async (_id: string | number, body: PolishUpdateRequest) => {
        sent.push(body);
        const change = meanwhile.shift();
        if (change) row = { ...row, ...change, updatedAt: `${row.updatedAt}+` };
        const { expected, ...fields } = body;
        if (expected?.updatedAt !== row.updatedAt || expected?.status !== row.status) throw refuse();
        row = { ...row, ...fields, updatedAt: `${row.updatedAt}!` } as Polish;
        return row;
      },
      deletePolish: async () => {
        throw refuse();
      },
      getNailPhoto: async () => ({ photo: null }),
    },
  };
}

describe("changeFreshPolish, with another writer between the read and the write", () => {
  const owned = polish({ status: "owned", quantity: 1 });
  const more = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, 1) });

  it("makes the change again from what the polish is then", async () => {
    const { api, sent, row } = racing(owned, [{ quantity: 5 }, { notes: "from Angela" }]);
    assert.equal((await changeFreshPolish(owned, more, { api })).quantity, 6);
    assert.deepEqual(sent.map(({ quantity, expected }) => [quantity, expected?.quantity]), [[2, 1], [6, 5], [6, 5]]);
    assert.equal(row().notes, "from Angela");
  });

  it("writes nothing when the polish went somewhere else", async () => {
    const { api, sent, row } = racing(owned, [{ status: "archived" }]);
    await assert.rejects(changeFreshPolish(owned, more, { api }), (err: unknown) => {
      assert.equal((err as PolishChangedError).current.status, "archived");
      return true;
    });
    assert.equal(sent.length, 1);
    assert.equal(row().quantity, 1);
  });

  it("gives up on a polish that changes every time", async () => {
    const { api, sent } = racing(owned, [{ quantity: 2 }, { quantity: 3 }, { quantity: 4 }, { quantity: 5 }]);
    await assert.rejects(changeFreshPolish(owned, more, { api }), PolishChangedError);
    assert.equal(sent.length, 3);
  });
});

describe("changeFreshPolish, when the answer is lost", () => {
  const owned = polish({ status: "owned", quantity: 1 });
  const more = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, 1) });
  const lost = new TypeError("Failed to fetch");
  /** `after`: the polish when it is read again. */
  function losing(after: Polish | null, error: unknown = lost) {
    let reads = 0;
    return {
      getPolish: async () => {
        reads += 1;
        if (reads === 1) return owned;
        if (!after) throw lost;
        return after;
      },
      updatePolish: () => Promise.reject(error),
      deletePolish: () => Promise.reject(error),
      getNailPhoto: async () => ({ photo: null }),
    };
  }
  const later = "2026-01-01T00:00:09.000Z";

  it("looks again, and says that it worked when it did", async () => {
    const written = { ...owned, quantity: 2, updatedAt: later };
    assert.equal(await changeFreshPolish(owned, more, { api: losing(written) }), written);
    const undone = polish({ status: "owned", quantity: 3, updatedAt: later });
    const undo = () => ({ method: "update" as const, body: { status: "owned" as const, quantity: 1, undoArchive: true } });
    assert.equal(await changeFreshPolish(owned, undo, { api: losing(undone) }), undone, "the API knew the count");
  });

  it("fails when nothing was written, or when that cannot be found out", async () => {
    await assert.rejects(changeFreshPolish(owned, more, { api: losing(owned) }), lost);
    await assert.rejects(changeFreshPolish(owned, more, { api: losing(null) }), lost);
    // An answer is an answer.
    const refused = new ApiError(400, "no");
    await assert.rejects(changeFreshPolish(owned, more, { api: losing({ ...owned, quantity: 2, updatedAt: later }, refused) }), refused);
  });

  it("counts once when neither the answer nor the second look got through, and the user taps again", async () => {
    let row = polish({ id: "lost", status: "owned", quantity: 3 });
    let down = false;
    const api = {
      getPolish: async () => {
        if (down) throw lost;
        return row;
      },
      updatePolish: async (_id: string | number, { quantity, status }: PolishUpdateRequest) => {
        row = { ...row, quantity, status, updatedAt: `${row.updatedAt}+` };
        if (row.quantity === 2) {
          down = true;
          throw lost;
        }
        return row;
      },
      deletePolish: () => Promise.reject(lost),
      getNailPhoto: async () => ({ photo: null }),
    };
    const shown = row;
    const less = (now: Polish) => ({ method: "update" as const, body: quantityChangeUpdate(now, -1) });
    await assert.rejects(changeFreshPolish(shown, less, { api }), lost);
    down = false;
    // The row went back to three, so this tap is the same one.
    assert.equal((await changeFreshPolish(shown, less, { api })).quantity, 2);
    // Now it shows two, and one more goes.
    assert.equal((await changeFreshPolish(row, less, { api })).quantity, 1);
  });

  it("does not take another change for a tried date that was not saved", async () => {
    const noted = { ...owned, notes: "from Angela", updatedAt: later };
    const tried = () => ({ method: "update" as const, body: { triedAt: "2026-01-01" } });
    await assert.rejects(changeFreshPolish(owned, tried, { api: losing(noted) }), PolishChangedError);
    const saved = { ...owned, triedAt: "2026-01-01T00:00:00.000Z", updatedAt: later };
    assert.equal(await changeFreshPolish(owned, tried, { api: losing(saved) }), saved);
  });

  it("shows the polish as it is when something else was written since", async () => {
    const other = { ...owned, quantity: 9, updatedAt: later };
    await assert.rejects(changeFreshPolish(owned, more, { api: losing(other) }), (err: unknown) => {
      assert.equal((err as PolishChangedError).current, other);
      return true;
    });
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
