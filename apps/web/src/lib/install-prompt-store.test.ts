import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { INSTALL_PROMPT_DISMISSED_KEY, INSTALL_PROMPT_SNOOZE_MS } from "./install-prompt";
import { createInstallPromptStore } from "./install-prompt-store";

const NOW = 1_800_000_000_000;

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

function installEvent(outcome: "accepted" | "dismissed", prompt = async () => {}) {
  return Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: "web" }),
  });
}

function setup(initial?: Record<string, string>) {
  const storage = memoryStorage(initial);
  const target = new EventTarget();
  const store = createInstallPromptStore(() => storage, () => NOW);
  store.start(target);
  return { storage, target, store };
}

describe("install prompt store", () => {
  it("keeps an install event that fired before any page showed the hint", () => {
    const { store, target } = setup();
    const event = installEvent("accepted");
    target.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(store.getSnapshot().deferred, event);
  });

  it("remembers a dismissal for the next page load, until the snooze ends", () => {
    const { store, storage } = setup();
    let notified = 0;
    store.subscribe(() => notified++);
    store.dismiss();
    assert.equal(notified, 1);
    assert.equal(store.getSnapshot().snoozed, true);
    const stored = { [INSTALL_PROMPT_DISMISSED_KEY]: storage.data.get(INSTALL_PROMPT_DISMISSED_KEY)! };
    assert.equal(setup(stored).store.getSnapshot().snoozed, true);
    const expired = { [INSTALL_PROMPT_DISMISSED_KEY]: String(NOW - INSTALL_PROMPT_SNOOZE_MS - 1) };
    assert.equal(setup(expired).store.getSnapshot().snoozed, false);
  });

  it("marks the app installed when the browser dialog is accepted or the app is installed", async () => {
    const accepted = setup();
    accepted.target.dispatchEvent(installEvent("accepted"));
    await accepted.store.promptInstall();
    assert.deepEqual(accepted.store.getSnapshot(), { deferred: null, installed: true, snoozed: false });

    const fromMenu = setup();
    fromMenu.target.dispatchEvent(new Event("appinstalled"));
    assert.equal(fromMenu.store.getSnapshot().installed, true);
  });

  it("treats turning down the browser dialog as Not now", async () => {
    const { store, storage, target } = setup();
    target.dispatchEvent(installEvent("dismissed"));
    await store.promptInstall();
    assert.deepEqual(store.getSnapshot(), { deferred: null, installed: false, snoozed: true });
    assert.equal(storage.data.get(INSTALL_PROMPT_DISMISSED_KEY), String(NOW));
  });

  it("does not snooze when the browser dialog fails to open", async () => {
    const { store, target } = setup();
    target.dispatchEvent(installEvent("dismissed", () => Promise.reject(new Error("not allowed"))));
    await store.promptInstall();
    assert.deepEqual(store.getSnapshot(), { deferred: null, installed: false, snoozed: false });
  });

  it("offers again to a hint that mounts after the snooze ended, without a reload", () => {
    for (const blocked of [false, true]) {
      const storage = memoryStorage();
      let now = NOW;
      const store = createInstallPromptStore(
        () => {
          if (blocked) throw new Error("blocked");
          return storage;
        },
        () => now,
      );
      const target = new EventTarget();
      store.start(target);
      store.dismiss();
      now += INSTALL_PROMPT_SNOOZE_MS - 1;
      store.start(target);
      assert.equal(store.getSnapshot().snoozed, true);
      now += 1;
      store.start(target);
      assert.equal(store.getSnapshot().snoozed, false);
    }
  });

  it("listens once, however many hints mount", () => {
    const { store, target } = setup();
    store.start(target);
    let notified = 0;
    store.subscribe(() => notified++);
    target.dispatchEvent(installEvent("accepted"));
    assert.equal(notified, 1);
  });

  it("still hides for this visit when storage is blocked", () => {
    const store = createInstallPromptStore(() => {
      throw new Error("blocked");
    });
    store.start(new EventTarget());
    store.dismiss();
    store.start(new EventTarget());
    assert.equal(store.getSnapshot().snoozed, true);
  });
});
