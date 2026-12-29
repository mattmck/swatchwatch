import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ManicurePolish } from "swatchwatch-shared";
import { createQuickLogAttempts } from "./quick-log-attempts";

// The rule itself is tested where it is: `packages/shared/src/manis/quick-log.test.ts`.
const request = { wornOn: "2026-12-27", polishes: [{ shadeId: "1", role: "color" as const }] };

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    keys: () => [...values.keys()],
  };
}

describe("quick log attempts in the browser", () => {
  it("a page loaded again means the same mani, until they are cleared", () => {
    const storage = memoryStorage();
    const page = createQuickLogAttempts(() => storage);
    const first = page.find(request);
    page.confirm(first.requestId, { id: "5", wornOn: "2026-12-27", polishes: [{ shadeId: "1" }] as ManicurePolish[] });
    assert.deepEqual(storage.keys(), ["swatchwatch:quick-log-attempts"]);
    const reloaded = createQuickLogAttempts(() => storage).find(request);
    assert.deepEqual([reloaded.requestId, reloaded.confirmed], [first.requestId, true]);
    page.clear();
    assert.deepEqual(storage.keys(), []);
  });

  it("works where the browser has no storage", () => {
    const page = createQuickLogAttempts(() => null);
    assert.equal(page.find(request).requestId, page.find(request).requestId);
  });
});
