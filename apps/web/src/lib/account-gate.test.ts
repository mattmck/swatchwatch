import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AccountProfile } from "swatchwatch-shared";
import { checkAccount, markAccountReady, noticeNoAccount, onNoAccount, readAccountReady } from "./account-gate";

const profile = (displayName: string | null): AccountProfile => ({ userId: 7, email: "ada@example.com", displayName });
const failure = (status: number, code?: string) => Object.assign(new Error("x"), { status, body: { code } });

function sources(overrides: Partial<Parameters<typeof checkAccount>[0]> = {}) {
  const saved: string[] = [];
  return {
    saved,
    args: {
      load: async () => profile(null),
      save: async (name: string) => {
        saved.push(name);
        return profile(name);
      },
      tokenName: undefined,
      readyBefore: false,
      ...overrides,
    },
  };
}

const state = async (overrides: Partial<Parameters<typeof checkAccount>[0]>) =>
  (await checkAccount(sources(overrides).args)).state;

describe("checkAccount", () => {
  it("lets an account with a stored name in without writing anything", async () => {
    const { args, saved } = sources({ load: async () => profile("Ada"), tokenName: "Someone Else" });
    assert.deepEqual(await checkAccount(args), { state: "ready", profile: profile("Ada") });
    assert.deepEqual(saved, []);
  });

  it("stores the sign-in's name when the account has none", async () => {
    const { args, saved } = sources({ tokenName: "  Ada  Lovelace " });
    assert.deepEqual(await checkAccount(args), { state: "ready", profile: profile("Ada Lovelace") });
    assert.deepEqual(saved, ["Ada Lovelace"]);
  });

  it("asks when the sign-in has no real name, even for a returning account", async () => {
    for (const tokenName of [undefined, "", "unknown", "ada@example.com"]) {
      assert.equal(await state({ tokenName, readyBefore: true }), "needs-name", String(tokenName));
    }
  });

  it("does not block on a name that could not be saved", async () => {
    const save = async () => {
      throw failure(503);
    };
    assert.deepEqual(await checkAccount(sources({ tokenName: "Ada", save }).args), { state: "ready", profile: null });
  });

  it("says why an account cannot be used", async () => {
    const loading = (error: unknown) => ({
      load: async () => {
        throw error;
      },
      readyBefore: true,
    });
    assert.equal(await state(loading(failure(403, "account_suspended"))), "suspended");
    assert.equal(await state(loading(failure(403))), "rejected");
    assert.equal(await state(loading(failure(401))), "rejected");
    assert.equal(await state(loading(failure(404))), "ready", "an API without the route");
  });

  it("asks before starting an account, also with a name in the sign-in, and says when one was deleted", async () => {
    const load = async () => {
      throw failure(401, "no_account");
    };
    for (const readyBefore of [false, true]) {
      const { args, saved } = sources({ load, tokenName: "Ada", readyBefore });
      assert.deepEqual(await checkAccount(args), { state: "no-account", deleted: readyBefore });
      assert.deepEqual(saved, []);
    }
  });

  it("holds a first-timer while the API is down, and lets a returning one through", async () => {
    for (const error of [failure(500), failure(503), new TypeError("Failed to fetch")]) {
      const load = async () => {
        throw error;
      };
      assert.equal(await state({ load }), "unreachable");
      assert.equal(await state({ load, readyBefore: true }), "ready");
    }
  });
});

describe("account ready marker", () => {
  it("is per account, and survives blocked storage", () => {
    const values = new Map<string, string>();
    const storage = {
      get length() {
        return values.size;
      },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    };
    markAccountReady(storage, "a", true);
    assert.equal(readAccountReady(storage, "a"), true);
    assert.equal(readAccountReady(storage, "b"), false);
    markAccountReady(storage, "a", false);
    assert.equal(readAccountReady(storage, "a"), false);
    values.set("swatchwatch:api-cache:v1:a:owned-list:", "{}");
    assert.equal(readAccountReady(storage, "a"), true, "used here before the marker existed");
    assert.equal(readAccountReady(storage, "b"), false);
    assert.equal(readAccountReady(null, "a"), false);
    assert.doesNotThrow(() => markAccountReady(null, "a", true));
  });
});

describe("an open page whose account was deleted elsewhere", () => {
  it("hears about it from any refused call, and only from that refusal", () => {
    let heard = 0;
    const stop = onNoAccount(() => (heard += 1));
    noticeNoAccount(failure(401));
    noticeNoAccount(failure(403, "account_suspended"));
    noticeNoAccount(new TypeError("Failed to fetch"));
    assert.equal(heard, 0);
    noticeNoAccount(failure(401, "no_account"));
    assert.equal(heard, 1);
    stop();
    noticeNoAccount(failure(401, "no_account"));
    assert.equal(heard, 1);
  });
});
