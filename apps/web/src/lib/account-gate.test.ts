import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AccountProfile } from "swatchwatch-shared";
import {
  checkAccount,
  emailChoiceIsDue,
  markAccountReady,
  markEmailChoiceDue,
  noticeNoAccount,
  onNoAccount,
  readAccountReady,
  readEmailChoiceDue,
} from "./account-gate";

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
      askEmailNow: true,
      ...overrides,
    },
  };
}

function memoryStorage() {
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
  return { storage, values };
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
      assert.deepEqual(
        await checkAccount(sources({ tokenName, readyBefore: true }).args),
        { state: "needs-setup", name: "", email: null, profile: profile(null) },
        String(tokenName),
      );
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
      assert.deepEqual(await checkAccount(args), { state: "no-account", deleted: readyBefore, emailChoiceFor: null });
      assert.deepEqual(saved, []);
    }
  });

  it("does not ask someone who is not invited for a name (#1177)", async () => {
    const error = failure(401, "no_account");
    (error as unknown as { body: Record<string, unknown> }).body.invited = false;
    const load = async () => {
      throw error;
    };
    for (const readyBefore of [false, true]) {
      const { args, saved } = sources({ load, tokenName: "Ada", readyBefore });
      assert.deepEqual(await checkAccount(args), { state: "not-invited", deleted: readyBefore });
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

describe("the question about email (#1081)", () => {
  const unasked = (displayName: string | null): AccountProfile => ({ ...profile(displayName), emailPreferences: null });

  it("is asked with the name filled in, and stores nothing by itself", async () => {
    for (const [stored, tokenName, name] of [
      ["Ada", "Someone Else", "Ada"],
      [null, " Ada  Lovelace ", "Ada Lovelace"],
      [null, "unknown", ""],
    ] as const) {
      const { args, saved } = sources({ load: async () => unasked(stored), tokenName });
      assert.deepEqual(await checkAccount(args), {
        state: "needs-setup",
        name,
        email: "ada@example.com",
        profile: unasked(stored),
      });
      assert.deepEqual(saved, []);
    }
  });

  it("does not interrupt someone who is using the app", async () => {
    const args = { readyBefore: true, askEmailNow: false };
    const named = sources({ ...args, load: async () => unasked("Ada") });
    assert.deepEqual(await checkAccount(named.args), { state: "ready", profile: unasked("Ada") });
    const claimed = sources({ ...args, load: async () => unasked(null), tokenName: "Ada" });
    assert.equal((await checkAccount(claimed.args)).state, "ready");
    assert.deepEqual(claimed.saved, ["Ada"]);
  });

  it("goes with the name when that has to be asked anyway", async () => {
    const { args } = sources({ readyBefore: true, askEmailNow: false, load: async () => unasked(null) });
    assert.deepEqual(await checkAccount(args), {
      state: "needs-setup",
      name: "",
      email: "ada@example.com",
      profile: unasked(null),
    });
  });

  it("is not asked once answered, without an address, or while email is off", async () => {
    const answered = { ...profile("Ada"), emailPreferences: { welcome: false, newsletter: false } };
    for (const answer of [answered, { ...unasked("Ada"), email: null }, profile("Ada")]) {
      assert.deepEqual(await checkAccount(sources({ load: async () => answer }).args), { state: "ready", profile: answer });
      assert.equal(emailChoiceIsDue(answer), false);
    }
    assert.equal(emailChoiceIsDue(unasked("Ada")), true);
  });

  it("never holds up a returning person whose API cannot be reached", async () => {
    const load = async () => {
      throw failure(503);
    };
    for (const askEmailNow of [false, true]) {
      assert.equal(await state({ load, readyBefore: true, askEmailNow }), "ready");
    }
  });

  it("goes by the address in the refusal when there is no account yet", async () => {
    const refusal = (emailChoiceFor: unknown) =>
      Object.assign(new Error("x"), { status: 401, body: { code: "no_account", emailChoiceFor } });
    for (const [sent, asked] of [["ada@example.com", "ada@example.com"], [undefined, null], ["", null], [7, null]]) {
      const load = async () => {
        throw refusal(sent);
      };
      assert.deepEqual(await checkAccount(sources({ load }).args), {
        state: "no-account",
        deleted: false,
        emailChoiceFor: asked,
      });
    }
  });

  it("does not take the address from a refused save, only from the refused read", async () => {
    const save = async () => {
      throw Object.assign(new Error("x"), { status: 401, body: { code: "no_account", emailChoiceFor: "ada@example.com" } });
    };
    assert.deepEqual(await checkAccount(sources({ tokenName: "Ada", save }).args), {
      state: "no-account",
      deleted: true,
      emailChoiceFor: null,
    });
  });

  it("is remembered for the next visit per account, without the address", () => {
    const { storage, values } = memoryStorage();
    markEmailChoiceDue(storage, "a", true);
    assert.equal(readEmailChoiceDue(storage, "a"), true);
    assert.equal(readEmailChoiceDue(storage, "b"), false);
    assert.deepEqual([...values], [["swatchwatch:email-choice-due:a", "1"]]);
    markEmailChoiceDue(storage, "a", false);
    assert.equal(readEmailChoiceDue(storage, "a"), false);
    assert.equal(readEmailChoiceDue(null, "a"), false);
    assert.doesNotThrow(() => markEmailChoiceDue(null, "a", true));
  });
});

describe("account ready marker", () => {
  it("is per account, and survives blocked storage", () => {
    const { storage, values } = memoryStorage();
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
