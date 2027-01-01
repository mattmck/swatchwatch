import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import { createApiCache, isInventoryCacheKey, MANIS_CACHE_KEY } from "./api-cache";
import type { CollectionChange } from "./collection-events";
import { createCollectionWrite } from "./collection-writes";

function setup(session = () => true) {
  const steps: string[] = [];
  const changes: CollectionChange[] = [];
  const write = createCollectionWrite({
    session: () => session,
    invalidate: async (change) => void steps.push(change.manis ? "invalidate+manis" : "invalidate"),
    notify: (change) => {
      steps.push("notify");
      changes.push(change);
    },
  });
  return { steps, changes, write };
}

const failure = (status?: number) => Object.assign(new Error("no"), status === undefined ? {} : { status });

describe("collectionWrite", () => {
  it("drops the saved copies, then tells the screens, then answers", async () => {
    const { steps, changes, write } = setup();
    const polish = { id: "7" } as Polish;
    assert.equal(await write(Promise.resolve(polish), { polish: (p) => p }), polish);
    assert.deepEqual(steps, ["invalidate", "notify"]);
    assert.deepEqual(changes, [{ manis: false, polish }]);
  });

  it("says when the mani log changed", async () => {
    const { steps, changes, write } = setup();
    await write(Promise.resolve({}), { manis: true });
    assert.deepEqual(steps, ["invalidate+manis", "notify"]);
    assert.equal(changes[0].manis, true);
  });

  it("is silent when nothing was written: a refusal, or a request that did not write", async () => {
    const { steps, write } = setup();
    await assert.rejects(write(Promise.reject(failure(409))), /no/);
    await write(Promise.resolve({ status: "unmatched" }), { wrote: (r) => r.status === "matched" });
    assert.deepEqual(steps, []);
  });

  it("refused because the polish is not as it was read: the copies are old, and the screens get it as it is", async () => {
    const { steps, changes, write } = setup();
    const polish = { id: "7", status: "owned" } as Polish;
    const refused = Object.assign(failure(409), { body: { error: "changed", code: "polish_changed", polish } });
    await assert.rejects(write(Promise.reject(refused)), /no/);
    assert.deepEqual([steps, changes], [["invalidate", "notify"], [{ manis: false, polish }]]);
  });

  it("an answer from before a sign-out reaches nobody's screens", async () => {
    const { steps, write } = setup(() => false);
    const polish = { id: "7" } as Polish;
    await write(Promise.resolve(polish), { polish: (p) => p });
    await assert.rejects(write(Promise.reject(Object.assign(failure(409), { body: { code: "polish_changed", polish } }))), /no/);
    assert.deepEqual(steps, []);
  });

  it("nor does one that arrived just before it: the sign-out came while the copies were dropped", async () => {
    let signedIn = true;
    const told: CollectionChange[] = [];
    const write = createCollectionWrite({ session: () => () => signedIn, invalidate: async () => void (signedIn = false), notify: (change) => void told.push(change) });
    await write(Promise.resolve({ id: "7" } as Polish), { polish: (p) => p });
    assert.deepEqual(told, []);
  });

  it("after a failure that may have been carried out the screens ask again, the saved copies stay, and it still fails", async () => {
    for (const status of [undefined, 0, 500, 503]) {
      const { steps, write } = setup();
      await assert.rejects(write(Promise.reject(failure(status))), /no/);
      assert.deepEqual(steps, ["notify"], String(status));
    }
  });

  it("a tap while offline leaves the copies readable on the next offline start", async () => {
    const stored = new Map<string, string>();
    const store = {
      getItem: async (key: string) => stored.get(key) ?? null,
      setItem: async (key: string, value: string) => void stored.set(key, value),
      removeItem: async (key: string) => void stored.delete(key),
      getAllKeys: async () => [...stored.keys()],
    };
    const cache = createApiCache(store);
    await cache.write("1", "polishes:{}", ["a"]);
    await cache.write("1", "manis", ["b"]);
    const write = createCollectionWrite({
    session: () => () => true,
      invalidate: ({ manis }) => cache.invalidate((key) => isInventoryCacheKey(key) || (manis && key === MANIS_CACHE_KEY)),
      notify: () => undefined,
    });
    await assert.rejects(write(Promise.reject(failure(0)), { manis: true }));
    const nextStart = createApiCache(store);
    assert.deepEqual((await nextStart.read("1", "polishes:{}"))?.data, ["a"]);
    assert.deepEqual((await nextStart.read("1", "manis"))?.data, ["b"]);

    await write(Promise.resolve({}), { manis: true });
    assert.equal(stored.size, 0, "a write that worked still drops them");
  });

  it("tells the screens also when the saved copies could not be dropped", async () => {
    let told = false;
    const write = createCollectionWrite({
    session: () => () => true,
      invalidate: () => Promise.reject(new Error("storage")),
      notify: () => (told = true),
    });
    await write(Promise.resolve(1));
    assert.equal(told, true);
  });
});
