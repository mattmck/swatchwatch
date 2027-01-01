import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cacheStorageKey, createApiCache, GAPS_CACHE_KEY, isExpired, isInventoryCacheKey, MAX_AGE_MS, STORAGE_PLACES_CACHE_KEY, type KeyValueStore } from "./api-cache";

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => void data.set(k, v),
    removeItem: async (k) => void data.delete(k),
    getAllKeys: async () => [...data.keys()],
  };
}

describe("api cache", () => {
  it("round-trips per user scope", async () => {
    let now = 1_000;
    const cache = createApiCache(memoryStore(), () => now);
    await cache.write("1", "polishes", { total: 3 });
    assert.deepEqual((await cache.read<{ total: number }>("1", "polishes"))?.data, { total: 3 });
    assert.equal(await cache.read("2", "polishes"), null);
    now = 5_000;
    assert.equal((await cache.read("1", "polishes"))?.savedAt, 1_000);
  });

  it("drops expired and corrupt entries", async () => {
    const store = memoryStore();
    let now = 0;
    const cache = createApiCache(store, () => now);
    await cache.write("1", "k", 1);
    now = MAX_AGE_MS + 1;
    assert.equal(await cache.read("1", "k"), null);
    assert.equal(store.data.size, 0);
    store.data.set(cacheStorageKey("1", "bad"), "{not json");
    assert.equal(await cache.read("1", "bad"), null);
  });

  it("keeps what only this device has, however old", async () => {
    let now = 0;
    const cache = createApiCache(memoryStore(), () => now);
    await cache.write("1", "look-names", "mine");
    now = MAX_AGE_MS * 50;
    assert.equal((await cache.read("1", "look-names", { keep: true }))?.data, "mine");
  });

  it("clear removes only cache entries", async () => {
    const store = memoryStore();
    const cache = createApiCache(store);
    await cache.write("1", "a", 1);
    store.data.set("swatchwatch.auth.v1", "keep");
    await cache.clear();
    assert.deepEqual([...store.data.keys()], ["swatchwatch.auth.v1"]);
  });

  it("drops an answer to a request that began before a sign-out, and keeps the next user's", async () => {
    const store = memoryStore();
    const cache = createApiCache(store);
    const before = cache.writer();
    await before("1", "manis", ["first"]);
    assert.equal(store.data.size, 1);

    const cleared = cache.clear();
    await before("1", "manis", ["private note"]);
    await cleared;
    await before("1", "manis", ["private note"]);
    assert.equal(store.data.size, 0);

    await cache.writer()("2", "manis", ["theirs"]);
    assert.deepEqual([...store.data.keys()], [cacheStorageKey("2", "manis")]);
  });

  it("treats a far-future timestamp as expired", () => {
    assert.equal(isExpired(10_000_000, 1_000), true);
    assert.equal(isExpired(1_000, 2_000), false);
  });
});

describe("inventory invalidation", () => {
  it("drops the inventory-derived entries and nothing else", async () => {
    const store = memoryStore();
    const cache = createApiCache(store);
    for (const key of ["polishes:{}", "home-summary", "collection-stats", GAPS_CACHE_KEY, STORAGE_PLACES_CACHE_KEY, "manis", "shelf", "user-features"]) {
      await cache.write("12", key, 1);
    }
    store.data.set("other:home-summary", "keep");
    await cache.invalidate(isInventoryCacheKey);
    assert.deepEqual(
      [...store.data.keys()].sort(),
      [cacheStorageKey("12", "manis"), cacheStorageKey("12", "shelf"), cacheStorageKey("12", "user-features"), "other:home-summary"].sort(),
    );
  });
});
