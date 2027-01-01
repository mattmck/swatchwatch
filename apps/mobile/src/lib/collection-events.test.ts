import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createRefreshGate, notifyCollectionChanged, onCollectionChanged, type CollectionChange } from "./collection-events";

const CHANGE: CollectionChange = { manis: false };

describe("collection events", () => {
  it("calls every listener until it unsubscribes", () => {
    let a = 0;
    let b = 0;
    const offA = onCollectionChanged(() => (a += 1));
    const offB = onCollectionChanged(() => (b += 1));
    notifyCollectionChanged(CHANGE);
    offA();
    notifyCollectionChanged(CHANGE);
    offB();
    notifyCollectionChanged(CHANGE);
    assert.equal(a, 1);
    assert.equal(b, 2);
  });

  it("keeps going when a listener throws", () => {
    let called = false;
    const offBad = onCollectionChanged(() => {
      throw new Error("boom");
    });
    const offGood = onCollectionChanged(() => (called = true));
    notifyCollectionChanged(CHANGE);
    offBad();
    offGood();
    assert.equal(called, true);
  });
});

describe("createRefreshGate", () => {
  it("refreshes at once in front, and once on return after any number of changes behind", () => {
    let refreshes = 0;
    const refresh = () => (refreshes += 1);
    const gate = createRefreshGate();
    gate.focus(refresh);
    assert.equal(refreshes, 0, "nothing changed yet");
    gate.changed(refresh);
    assert.equal(refreshes, 1);

    gate.blur();
    gate.changed(refresh);
    gate.changed(refresh);
    assert.equal(refreshes, 1);
    gate.focus(refresh);
    assert.equal(refreshes, 2);
    gate.blur();
    gate.focus(refresh);
    assert.equal(refreshes, 2);
  });
});
