import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ManicurePolish } from "swatchwatch-shared";
import { createQuickLogAttempts, isStillQuickLog } from "./quick-log-attempts";

const request = (ids: string[], wornOn = "2026-12-27") => ({ wornOn, polishes: ids.map((shadeId) => ({ shadeId, role: "color" as const })) });

function memoryStorage() {
  const values = new Map<string, string>();
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value) };
}

describe("quick log attempts", () => {
  it("two buttons for one polish, and a page loaded again, mean the same mani", () => {
    const storage = memoryStorage();
    const page = createQuickLogAttempts(() => storage);
    const first = page.find(request(["1"]));
    assert.equal(page.find(request(["1"])).requestId, first.requestId);
    page.confirm(first.requestId);
    const reloaded = createQuickLogAttempts(() => storage).find(request(["1"]));
    assert.deepEqual([reloaded.requestId, reloaded.confirmed], [first.requestId, true]);
  });

  it("a mani that has the polish with others counts; one with more polishes than were logged does not", () => {
    const page = createQuickLogAttempts(() => null);
    const pair = page.find(request(["1", "2"]));
    assert.equal(page.find(request(["1"])).requestId, pair.requestId);
    assert.notEqual(page.find(request(["1", "3"])).requestId, pair.requestId);
  });

  it("another polish, another day and an undone mani are new ones", () => {
    const page = createQuickLogAttempts(() => null);
    const first = page.find(request(["1"]));
    assert.notEqual(page.find(request(["2"])).requestId, first.requestId);
    page.forget(first.requestId);
    const second = page.find(request(["1"]));
    assert.notEqual(second.requestId, first.requestId);
    assert.notEqual(page.find(request(["1"], "2026-12-28")).requestId, second.requestId);
  });

  it("works with storage that is blocked or holds something else", () => {
    const blocked = { getItem: () => "{not json", setItem: () => { throw new Error("full"); } };
    const page = createQuickLogAttempts(() => blocked);
    assert.equal(page.find(request(["1"])).requestId, page.find(request(["1"])).requestId);
  });

  it("isStillQuickLog notices a mani that was edited since", () => {
    const polishes = [{ shadeId: "1" }, { shadeId: "2" }] as ManicurePolish[];
    assert.equal(isStillQuickLog({ wornOn: "2026-12-27", polishes }, request(["1"])), true);
    assert.equal(isStillQuickLog({ wornOn: "2026-12-26", polishes }, request(["1"])), false);
    assert.equal(isStillQuickLog({ wornOn: "2026-12-27", polishes }, request(["3"])), false);
  });
});
