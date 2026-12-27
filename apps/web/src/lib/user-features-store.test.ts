import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { allUserFeatures, type UserFeatures } from "swatchwatch-shared";
import {
  createUserFeaturesStore,
  featureGateView,
  FEATURES_REFRESH_MS,
  FEATURES_TIMEOUT_MS,
  FEATURES_UNKNOWN,
  manualFormAlwaysOpen,
  USER_FEATURES_STORAGE_KEY,
} from "./user-features-store";

const ON = allUserFeatures(true);
const OFF = allUserFeatures(false);
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

type Answer = { features: UserFeatures; featuresUnavailable?: true };

function setup(stored?: string) {
  const saved = new Map(stored === undefined ? [] : [[USER_FEATURES_STORAGE_KEY, stored]]);
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" as DocumentVisibilityState });
  const requests: { interactive: boolean; answer: (value: Answer) => void; fail: () => void }[] = [];
  const store = createUserFeaturesStore({
    load: ({ interactive }) =>
      new Promise((resolve, reject) =>
        requests.push({ interactive, answer: resolve, fail: () => reject(new Error("offline")) })
      ),
    storage: () => ({
      getItem: (key) => saved.get(key) ?? null,
      setItem: (key, value) => void saved.set(key, value),
    }),
    page: () => page as unknown as Document,
  });
  const kept = () => JSON.parse(saved.get(USER_FEATURES_STORAGE_KEY) ?? "null");
  return { store, page, requests, kept };
}

beforeEach(() => mock.timers.enable({ apis: ["setInterval", "setTimeout", "Date"], now: 1_000_000 }));
afterEach(() => mock.timers.reset());

describe("the user features store", () => {
  it("with nothing stored every feature is off and nothing is known, until the answer comes and is kept", async () => {
    const { store, requests, kept } = setup();
    assert.deepEqual(store.get(), FEATURES_UNKNOWN);
    let calls = 0;
    store.subscribe(() => calls++);
    requests[0].answer({ features: ON });
    await settle();
    assert.deepEqual(store.get(), { features: ON, answered: true, known: true, failed: false });
    assert.deepEqual(kept(), ON);
    assert.equal(calls, 1);
  });

  it("draws the stored answer at once and corrects it in the background", async () => {
    const { store, requests, kept } = setup(JSON.stringify(ON));
    assert.deepEqual(store.get(), { features: ON, answered: false, known: true, failed: false });
    store.subscribe(() => {});
    requests[0].answer({ features: { ...ON, looks: false } });
    await settle();
    assert.equal(store.get().features.looks, false);
    assert.equal(kept().looks, false);
  });

  it("ignores a stored value it cannot read, and turns on nothing but true", () => {
    for (const stored of ["{", "null", "[]", '"x"']) assert.deepEqual(setup(stored).store.get(), FEATURES_UNKNOWN, stored);
    assert.deepEqual(setup('{"looks":"true","stats":1,"gapMap":true}').store.get().features, { ...OFF, gapMap: true });
  });

  it("keeps the last answer when a request fails, times out or has no real answer", async () => {
    const { store, requests, kept } = setup(JSON.stringify(ON));
    store.subscribe(() => {});
    requests[0].answer({ features: OFF, featuresUnavailable: true });
    await settle();
    assert.deepEqual(store.get(), { features: ON, answered: false, known: true, failed: true });
    assert.deepEqual(kept(), ON);

    void store.refresh();
    requests[1].fail();
    await settle();
    assert.equal(store.get().features.looks, true);

    void store.refresh();
    mock.timers.tick(FEATURES_TIMEOUT_MS);
    await settle();
    assert.deepEqual(store.get(), { features: ON, answered: false, known: true, failed: true });
  });

  it("with nothing stored a failure is said, and trying again clears it", async () => {
    const { store, requests } = setup();
    store.subscribe(() => {});
    requests[0].fail();
    await settle();
    assert.deepEqual(store.get(), { ...FEATURES_UNKNOWN, failed: true });
    void store.refresh();
    assert.equal(store.get().failed, false);
    requests[1].answer({ features: ON });
    await settle();
    assert.equal(store.get().answered, true);
  });

  it("asks again on an interval while someone is subscribed and the page is visible", async () => {
    const { store, page, requests } = setup();
    const next = async () => {
      requests.at(-1)?.answer({ features: ON });
      await settle();
      mock.timers.tick(FEATURES_REFRESH_MS + 50);
    };
    const unsubscribe = store.subscribe(() => {});
    assert.equal(requests.length, 1);
    await next();
    assert.equal(requests.length, 2);

    page.visibilityState = "hidden";
    await next();
    assert.equal(requests.length, 2, "not while hidden");
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    assert.equal(requests.length, 3, "at once when it is looked at again");

    unsubscribe();
    await next();
    await next();
    assert.equal(requests.length, 3, "not with nobody subscribed");
  });

  it("may lead to the sign-in only when a person asked, never from the timer", async () => {
    const { store, page, requests } = setup();
    store.subscribe(() => {});
    requests[0].answer({ features: ON });
    await settle();
    mock.timers.tick(FEATURES_REFRESH_MS + 50);
    requests[1].answer({ features: ON });
    await settle();
    mock.timers.setTime(Date.now() + FEATURES_REFRESH_MS);
    page.dispatchEvent(new Event("visibilitychange"));
    void store.refresh();
    assert.deepEqual(requests.map((request) => request.interactive), [false, false, false, true]);
  });

  it("a page opened in a background tab asks until it has an answer, and then rests", async () => {
    const { store, page, requests } = setup();
    page.visibilityState = "hidden";
    store.subscribe(() => {});
    assert.equal(requests.length, 1);
    requests[0].answer({ features: ON });
    await settle();
    assert.equal(store.get().features.looks, true);
    mock.timers.tick(FEATURES_REFRESH_MS + 50);
    assert.equal(requests.length, 1);
  });

  it("an answer to an older request does not undo a newer one", async () => {
    const { store, requests } = setup();
    store.subscribe(() => {});
    void store.refresh();
    requests[1].answer({ features: OFF });
    await settle();
    requests[0].answer({ features: ON });
    await settle();
    assert.deepEqual(store.get().features, OFF);
  });
});

describe("featureGateView", () => {
  const state = (features: UserFeatures, over = {}) => ({ ...FEATURES_UNKNOWN, features, ...over });

  it("opens on a stored or a fresh yes", () => {
    assert.equal(featureGateView(state(ON, { known: true }), "looks"), "open");
    assert.equal(featureGateView(state(ON, { known: true, answered: true }), "looks"), "open");
  });

  it("says not available only once that is known", () => {
    assert.equal(featureGateView(FEATURES_UNKNOWN, "looks"), "loading");
    assert.equal(featureGateView(state(OFF, { known: true }), "looks"), "loading", "stored, not confirmed yet");
    assert.equal(featureGateView(state(OFF, { known: true, answered: true }), "looks"), "closed");
    assert.equal(featureGateView(state(OFF, { known: true, failed: true }), "looks"), "closed");
    assert.equal(featureGateView(state(OFF, { failed: true }), "looks"), "failed");
  });
});

describe("manualFormAlwaysOpen", () => {
  const open = (query: string) => manualFormAlwaysOpen(new URLSearchParams(query));

  it("stays open for editing a polish and for finishing a scan", () => {
    for (const query of ["id=5&returnTo=/polishes", "capture=x&returnTo=/rapid-add", "barcode=1", "brand=OPI", "name=Red"]) {
      assert.equal(open(query), true, query);
    }
  });

  it("is gated as a plain way to add a polish", () => {
    assert.equal(open(""), false);
    assert.equal(open("returnTo=/rapid-add"), false);
  });
});
