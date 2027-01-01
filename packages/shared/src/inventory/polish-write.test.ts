import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishExpectation } from "../types/inventory";
import type { Polish, PolishUpdateRequest } from "../types/polish";
import {
  changedPolish,
  conflictBody,
  createTurns,
  hasLanded,
  isPolishUnchanged,
  MAX_WRITE_TRIES,
  outcomeUnknown,
  writeFromWhatIsThere,
} from "./polish-write";

const polish = (fields: Partial<Polish> = {}) => ({ id: "7", name: "Coral", brand: "B", status: "owned", quantity: 1, updatedAt: "v0", ...fields }) as Polish;
const changed = (now: Polish) => Object.assign(new Error("changed"), { status: 409, body: { error: "changed", code: "polish_changed", polish: now } });

describe("what a failure says", () => {
  it("only a 4xx says that nothing was written", () => {
    for (const status of [400, 401, 404, 409, 429]) assert.equal(outcomeUnknown({ status }), false, String(status));
    for (const error of [{ status: 0 }, { status: 500 }, { status: 503 }, new TypeError("Failed to fetch"), null, undefined]) {
      assert.equal(outcomeUnknown(error), true);
    }
  });

  it("reads the body of a 409 by its code", () => {
    const now = polish({ quantity: 4 });
    assert.equal(changedPolish(changed(now)), now);
    assert.equal(changedPolish({ ...changed(now), status: 500 }), null);
    assert.equal(changedPolish({ status: 409, body: { code: "polish_has_details", polish: now } }), null);
    assert.equal(changedPolish({ status: 409, body: { code: "polish_changed" } }), null, "an answer without the polish says nothing");
    for (const error of [null, undefined, new Error("x"), { status: 409 }, { status: 409, body: null }]) assert.equal(changedPolish(error), null);
    assert.deepEqual(conflictBody({ status: 409, body: { code: "a", more: 1 } }, "a"), { code: "a", more: 1 });
  });
});

describe("createTurns", () => {
  it("runs the changes of one key one after another, and those of another beside them", async () => {
    const inTurn = createTurns();
    const steps: string[] = [];
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = inTurn("a", async () => {
      steps.push("a1 starts");
      await gate;
      steps.push("a1 ends");
    });
    const second = inTurn("a", async () => void steps.push("a2"));
    await inTurn("b", async () => void steps.push("b1"));
    assert.deepEqual(steps, ["a1 starts", "b1"]);
    release();
    await Promise.all([first, second]);
    assert.deepEqual(steps, ["a1 starts", "b1", "a1 ends", "a2"]);
  });

  it("a change that failed does not hold up the next one", async () => {
    const inTurn = createTurns();
    const failed = inTurn("a", () => Promise.reject(new Error("no")));
    const next = inTurn("a", async () => "yes");
    await assert.rejects(failed, /no/);
    assert.equal(await next, "yes");
  });
});

describe("writeFromWhatIsThere", () => {
  /** Adds a bottle to what is there; `refusals` are what another device made of it right before each write. */
  function addBottle(refusals: Polish[], options: { decide?: (now: Polish) => number | null; error?: unknown } = {}) {
    const sent: { quantity: number; expected: PolishExpectation }[] = [];
    const failures: unknown[] = [];
    const run = writeFromWhatIsThere<number>(polish(), {
      decide: options.decide ?? ((now) => (now.quantity ?? 0) + 1),
      send: async (now, quantity, expected) => {
        sent.push({ quantity, expected });
        const next = refusals.shift();
        if (next) throw changed(next);
        if (options.error) throw options.error;
        return { ...now, quantity };
      },
      failed: async (error, now, quantity) => {
        failures.push(error);
        if (outcomeUnknown(error)) return { ...now, quantity };
        throw error;
      },
      keepsChanging: (now) => new Error(`still changing at ${now.quantity}`),
    });
    return { run, sent, failures };
  }

  it("sends what it was decided from as the condition", async () => {
    const { run, sent } = addBottle([]);
    assert.deepEqual(await run, { polish: polish({ quantity: 2 }), wrote: true, before: polish() });
    assert.deepEqual(sent, [{ quantity: 2, expected: { status: "owned", quantity: 1, updatedAt: "v0" } }]);
  });

  it("changed between the read and the write: decides again from the polish of the answer", async () => {
    const { run, sent } = addBottle([polish({ quantity: 4, updatedAt: "v1" })]);
    const { polish: now, before } = await run;
    assert.deepEqual([now.quantity, before.quantity], [5, 4], "its Undo goes back to four, not to the one first read");
    assert.deepEqual(sent.map((s) => s.expected.updatedAt), ["v0", "v1"]);
  });

  it("nothing to send, also on a second look, is no failure", async () => {
    const none = addBottle([], { decide: () => null });
    assert.deepEqual(await none.run, { polish: polish(), wrote: false, before: polish() });
    assert.equal(none.sent.length, 0);
    const gone = polish({ status: "archived" });
    const later = addBottle([gone], { decide: (now) => (now.status === "owned" ? 2 : null) });
    assert.deepEqual(await later.run, { polish: gone, wrote: false, before: gone });
    assert.equal(later.sent.length, 1);
  });

  it("gives up after three tries", async () => {
    const { run, sent } = addBottle([2, 3, 4, 5].map((quantity) => polish({ quantity })));
    await assert.rejects(run, /still changing at 4/);
    assert.deepEqual([sent.length, MAX_WRITE_TRIES], [3, 3]);
  });

  it("any other failure is the caller's to settle: it went through all the same, or it did not", async () => {
    const lost = addBottle([], { error: { status: 0 } });
    assert.deepEqual([(await lost.run).polish.quantity, lost.failures.length], [2, 1]);
    const refused = addBottle([], { error: Object.assign(new Error("bad"), { status: 400 }) });
    await assert.rejects(refused.run, /bad/);
  });
});

describe("hasLanded", () => {
  const before = polish();
  const after = (fields: Partial<Polish>) => polish({ updatedAt: "v1", ...fields });

  it("a polish nobody wrote to since has not taken the change, whatever it says", () => {
    assert.equal(isPolishUnchanged(before, polish()), true);
    assert.equal(isPolishUnchanged(before, after({})), false);
    assert.equal(isPolishUnchanged(before, polish({ quantity: 2 })), false);
    assert.equal(isPolishUnchanged(polish({ status: null, quantity: 0 }), polish({ status: undefined, quantity: undefined })), true);
    assert.equal(hasLanded({ kind: "update", patch: { status: "owned", quantity: 1 } }, before, polish()), false);
  });

  it("needs the status, the count and the tried date that were sent, all of them", () => {
    const own = { kind: "update", patch: { status: "owned", quantity: 1 } } as const;
    const wish = polish({ status: "wishlist", quantity: 0 });
    assert.equal(hasLanded(own, wish, after({ quantity: 1 })), true);
    assert.equal(hasLanded(own, wish, after({ quantity: 3 })), false, "another device's bottles");
    assert.equal(hasLanded(own, wish, after({ status: "archived" })), false);
    const tried = { kind: "update", patch: { triedAt: "2026-12-01" } } as const;
    assert.equal(hasLanded(tried, before, after({ triedAt: "2026-12-01T00:00:00.000Z" })), true);
    assert.equal(hasLanded(tried, before, after({ triedAt: null })), false);
    assert.equal(hasLanded({ kind: "update", patch: { triedAt: null } }, before, after({ triedAt: null })), true);
  });

  it("never says yes about something it does not compare: another device wrote, and what was typed here is gone", () => {
    const sent: PolishUpdateRequest[] = [{ notes: "two coats" }, { rating: 4 }, { purchasePrice: 9.5 }, { purchaseDate: "2026-12-01" }, { storagePlaceId: "31" }, { storagePlaceId: null, status: "owned" }, { status: "owned", quantity: 1, notes: "two coats" }];
    for (const patch of sent) {
      assert.equal(hasLanded({ kind: "update", patch }, before, after({ rating: 2 })), false, Object.keys(patch).join());
    }
    assert.equal(hasLanded({ kind: "update", patch: { notes: undefined, triedAt: null } }, before, after({ triedAt: null })), true, "a field left out was not sent");
  });

  it("what only says how to write is no field of the polish", () => {
    const patch: PolishUpdateRequest = { status: "owned", quantity: 2, captureId: "cap-1", quantityTyped: true, undoAdd: true, expected: { status: null } };
    assert.equal(hasLanded({ kind: "update", patch }, polish({ status: null }), after({ quantity: 2 })), true);
    assert.equal(hasLanded({ kind: "update", patch: { status: "archived", archiveReason: "used_up" } }, before, after({ status: "archived" })), true);
  });

  it("an undone archive may bring back more than was sent", () => {
    const undo = { kind: "update", patch: { status: "owned", quantity: 1, undoArchive: true } } as const;
    assert.equal(hasLanded(undo, polish({ status: "archived" }), after({ status: "destash", quantity: 4 })), true);
    assert.equal(hasLanded(undo, polish({ status: "archived" }), after({ status: "archived" })), false);
  });

  it("a ♡ that went off leaves the polish anywhere but on the wishlist; a removal leaves it nowhere", () => {
    const wish = polish({ status: "wishlist" });
    assert.equal(hasLanded({ kind: "off-wishlist" }, wish, after({ status: "archived" })), true);
    assert.equal(hasLanded({ kind: "off-wishlist" }, wish, after({ status: "wishlist" })), false);
    assert.equal(hasLanded({ kind: "remove" }, wish, after({ status: null })), true);
    assert.equal(hasLanded({ kind: "remove" }, wish, after({ status: "owned" })), false);
  });
});
