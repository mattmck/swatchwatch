import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { StoragePlacesResponse } from "swatchwatch-shared";
import { createStoragePlacesStore } from "./storage-places-store";

const answer = (...names: string[]): StoragePlacesResponse => ({
  places: names.map((name, i) => ({ id: String(i + 1), name, count: 0 })),
  withoutPlace: names.length,
});
const names = (store: ReturnType<typeof createStoragePlacesStore>) => store.get().places?.map((place) => place.name) ?? null;

/** A store whose loads are answered by hand. */
function manual() {
  const calls: { resolve: (value: StoragePlacesResponse) => void; reject: (error: unknown) => void }[] = [];
  const store = createStoragePlacesStore(() => new Promise((resolve, reject) => calls.push({ resolve, reject })));
  return { store, calls };
}

describe("the user's places in the browser", () => {
  it("shows what it knows while it asks again, and after a failure", async () => {
    const { store, calls } = manual();
    let told = 0;
    store.subscribe(() => (told += 1));
    const first = store.refresh();
    assert.deepEqual([store.get().places, store.get().loading], [null, true]);
    calls[0].resolve(answer("Bin 1"));
    await first;
    assert.deepEqual([names(store), store.get().withoutPlace, store.get().loading], [["Bin 1"], 1, false]);
    const second = store.refresh();
    assert.deepEqual(names(store), ["Bin 1"]);
    calls[1].reject(new Error("offline"));
    await second;
    assert.deepEqual([names(store), (store.get().failed as Error).message], [["Bin 1"], "offline"]);
    assert.equal(told, 4);
  });

  it("does not let an older answer write over a change", async () => {
    const { store, calls } = manual();
    const read = store.refresh();
    store.put(answer("Bin 1", "Bin 2"));
    calls[0].resolve(answer("Bin 1"));
    await read;
    assert.deepEqual(names(store), ["Bin 1", "Bin 2"]);
  });

  it("forgets one person's places, also those still on their way", async () => {
    const { store, calls } = manual();
    store.put(answer("Mum's bathroom"));
    const read = store.refresh();
    store.clear();
    calls[0].resolve(answer("Mum's bathroom"));
    await read;
    assert.equal(names(store), null);
  });
});
