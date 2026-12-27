import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { SIGN_OUT_REDIRECT_GRACE_MS, signOutOrLeave } from "./sign-out";

function recorder(overrides: Partial<Parameters<typeof signOutOrLeave>[0]> = {}) {
  const calls: string[] = [];
  const steps = {
    redirect: async () => void calls.push("redirect"),
    forgetLocally: async () => void calls.push("forget"),
    goHome: () => void calls.push("home"),
    wait: async (ms: number) => void calls.push(`wait:${ms}`),
    ...overrides,
  };
  return { calls, steps };
}

describe("signOutOrLeave", () => {
  it("forgets the account and goes home when the redirect cannot start", async () => {
    const { calls, steps } = recorder({
      wait: () => new Promise<void>(() => {}),
      redirect: async () => {
        throw new Error("interaction_in_progress");
      },
    });
    await signOutOrLeave(steps);
    assert.deepEqual(calls, ["forget", "home"], "without waiting out the time limit");
  });

  it("gives a started redirect time to unload the page, then falls back", async () => {
    const { calls, steps } = recorder();
    await signOutOrLeave(steps);
    assert.deepEqual(calls, ["redirect", `wait:${SIGN_OUT_REDIRECT_GRACE_MS}`, "forget", "home"]);
  });

  it("does not wait for ever on a redirect that never gets going", async () => {
    // The sign-in host's address list never arrives, so MSAL neither leaves nor fails.
    const { calls, steps } = recorder({ redirect: () => new Promise<void>(() => {}) });
    const done = await Promise.race([
      signOutOrLeave(steps).then(() => "left"),
      new Promise((resolve) => setTimeout(resolve, 100, "still waiting")),
    ]);
    assert.equal(done, "left");
    assert.deepEqual(calls, [`wait:${SIGN_OUT_REDIRECT_GRACE_MS}`, "forget", "home"]);
  });

  it("does nothing more while the redirect is unloading the page", async () => {
    // The page is gone before the wait ends: the wait never resolves.
    const { calls, steps } = recorder({ wait: () => new Promise<void>(() => {}) });
    void signOutOrLeave(steps);
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(calls, ["redirect"]);
  });

  it("still goes home when the account cannot be forgotten, and never rejects", async () => {
    const { calls, steps } = recorder({
      wait: () => new Promise<void>(() => {}),
      redirect: async () => {
        throw new Error("redirect failed");
      },
      forgetLocally: async () => {
        throw new Error("storage blocked");
      },
    });
    await signOutOrLeave(steps);
    assert.deepEqual(calls, ["home"]);

    await signOutOrLeave({
      redirect: async () => {
        throw new Error("redirect failed");
      },
      forgetLocally: async () => {},
      goHome: () => {
        throw new Error("navigation blocked");
      },
    });
  });
});
