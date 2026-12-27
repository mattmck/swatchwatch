import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";
import { cacheStorageKey, createApiCache } from "./api-cache";
import { createUserFeaturesStore, FEATURES_FOREGROUND_MS, FEATURES_SIGNED_OUT, USER_FEATURES_KEY } from "./user-features-store";

const ON = allUserFeatures(true);
const OFF = allUserFeatures(false);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const keyOf = (user: string) => cacheStorageKey(user, USER_FEATURES_KEY);

type Answer = { features: UserFeatures; featuresUnavailable?: true };

function setup(kept: Record<string, unknown> = {}) {
  const saved = new Map(Object.entries(kept).map(([user, value]) => [keyOf(user), JSON.stringify(value)]));
  const storage = {
    getItem: async (key: string) => saved.get(key) ?? null,
    setItem: async (key: string, value: string) => void saved.set(key, value),
    removeItem: async (key: string) => void saved.delete(key),
    getAllKeys: async () => [...saved.keys()],
  };
  const requests: { answer: (value: Answer) => void; fail: () => void }[] = [];
  const time = { now: 1_000_000 };
  const store = createUserFeaturesStore({
    load: () => new Promise((resolve, reject) => requests.push({ answer: resolve, fail: () => reject(new Error("offline")) })),
    storage,
    clock: () => time.now,
  });
  return { store, saved, storage, requests, time };
}

describe("the user features store", () => {
  it("with nothing kept everything is off and nothing is claimed, until the answer comes and is kept", async () => {
    const { store, saved, requests } = setup();
    void store.start("1");
    assert.deepEqual(store.get(), FEATURES_SIGNED_OUT);
    await settle();
    assert.deepEqual(store.get(), { ...FEATURES_SIGNED_OUT, restored: true });
    requests[0].answer({ features: ON });
    await settle();
    assert.deepEqual(store.get(), { features: ON, answered: true, known: true, failed: false, restored: true });
    assert.deepEqual(JSON.parse(saved.get(keyOf("1"))!), ON);
  });

  it("opens with the kept answer, also offline, and corrects it in the background", async () => {
    const { store, requests } = setup({ 1: ON });
    void store.start("1");
    await settle();
    assert.equal(store.get().features.maniLog, true);
    requests[0].fail();
    await settle();
    assert.equal(store.get().features.maniLog, true);
    assert.equal(store.get().failed, true);

    void store.refresh();
    requests[1].answer({ features: { ...ON, maniLog: false } });
    await settle();
    assert.equal(store.get().features.maniLog, false);
  });

  it("does not take \"could not be read\" for an answer", async () => {
    const { store, saved, requests } = setup({ 1: ON });
    void store.start("1");
    await settle();
    requests[0].answer({ features: OFF, featuresUnavailable: true });
    await settle();
    assert.deepEqual(store.get().features, ON);
    assert.deepEqual(JSON.parse(saved.get(keyOf("1"))!), ON);
  });

  it("treats a feature this version does not know as absent", async () => {
    const { store, requests } = setup();
    void store.start("1");
    await settle();
    requests[0].answer({ features: { ...ON, somethingNew: true } as UserFeatures });
    await settle();
    assert.deepEqual(store.get().features, ON);
  });

  it("forgets the answer on sign-out, and one still on its way", async () => {
    const { store, saved, storage, requests } = setup({ 1: ON });
    void store.start("1");
    await settle();
    store.clear();
    await createApiCache(storage).clear();
    assert.deepEqual(store.get(), FEATURES_SIGNED_OUT);
    requests[0].answer({ features: ON });
    await settle();
    assert.deepEqual(store.get(), FEATURES_SIGNED_OUT);
    assert.equal(saved.size, 0);
  });

  it("never shows another account's answer, and drops its copy", async () => {
    const { store, saved, requests } = setup({ 1: ON });
    void store.start("2");
    await settle();
    assert.deepEqual(store.get(), { ...FEATURES_SIGNED_OUT, restored: true });
    assert.equal(saved.has(keyOf("1")), false);

    // The account changes while the answer for the first one is on its way.
    void store.start("3");
    await settle();
    requests[0].answer({ features: ON });
    await settle();
    assert.equal(store.get().known, false);
    requests[1].answer({ features: OFF });
    await settle();
    assert.equal(store.get().answered, true);
    assert.deepEqual([...saved.keys()], [keyOf("3")]);
  });

  it("asks again when due, one request at a time, and not while signed out", async () => {
    const { store, requests, time } = setup();
    store.refreshIfDue(0);
    assert.equal(requests.length, 0);
    void store.start("1");
    await settle();
    time.now += FEATURES_FOREGROUND_MS;
    store.refreshIfDue(FEATURES_FOREGROUND_MS);
    assert.equal(requests.length, 1, "the first request is still out");
    requests[0].answer({ features: ON });
    await settle();
    store.refreshIfDue(FEATURES_FOREGROUND_MS);
    assert.equal(requests.length, 2);
    requests[1].answer({ features: ON });
    await settle();
    store.refreshIfDue(FEATURES_FOREGROUND_MS);
    assert.equal(requests.length, 2, "asked just now");
  });

  it("with nothing kept a failure is said, and trying again clears it", async () => {
    const { store, requests } = setup();
    void store.start("1");
    await settle();
    requests[0].fail();
    await settle();
    assert.equal(store.get().failed, true);
    void store.refresh();
    assert.equal(store.get().failed, false);
  });
});
