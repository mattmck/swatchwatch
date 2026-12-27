import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAccountProfile, saveDisplayName } from "./account-api";
import { accountProfileStore } from "./account-profile-store";
import { accountDeleteErrorMessage, ACCOUNT_DELETE_UNCONFIRMED_MESSAGE } from "./account-deletion";
import { deleteAccount, getCurrentUserId, listPolishes } from "./api";
import { setAccessToken, setAccessTokenProvider, setAuthOffline } from "./auth-token";
import { isApiUnreachable } from "./offline";

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
  setAccessTokenProvider(null);
  setAccessToken(null);
  setAuthOffline(false);
});

describe("an API call whose token could not be renewed", () => {
  it("fails as a lost connection, without asking the API to refuse it", async () => {
    let requests = 0;
    globalThis.fetch = async () => {
      requests += 1;
      return Response.json({ error: "Missing or malformed Authorization header" }, { status: 401 });
    };
    setAccessTokenProvider(async () => {
      setAuthOffline(true);
      return null;
    });
    const error = await listPolishes().then(() => null, (reason: unknown) => reason);
    assert.equal(isApiUnreachable(error, false), true);
    assert.equal(requests, 0);
  });
});

describe("account deletion (#936)", () => {
  it("gives up on a request that never answers, and does not say that nothing was deleted", async () => {
    let asked = 0;
    AbortSignal.timeout = (ms) => {
      asked = ms;
      return realTimeout.call(AbortSignal, 5);
    };
    globalThis.fetch = (_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));
    setAccessToken("token");

    const error = await Promise.race([
      deleteAccount().then(() => null, (reason: unknown) => reason),
      new Promise((resolve) => setTimeout(resolve, 200, "still waiting")),
    ]);
    assert.notEqual(error, "still waiting");
    assert.equal(accountDeleteErrorMessage(error), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(asked, 60_000);
  });

  it("gives up on a token renewal that hangs, and deletes nothing if the token arrives later", async () => {
    AbortSignal.timeout = () => realTimeout.call(AbortSignal, 5);
    let requests = 0;
    globalThis.fetch = async () => {
      requests += 1;
      return Response.json({});
    };
    let renew: (token: string) => void = () => {};
    setAccessTokenProvider(() => new Promise((resolve) => (renew = resolve)));

    const error = await Promise.race([
      deleteAccount().then(() => null, (reason: unknown) => reason),
      new Promise((resolve) => setTimeout(resolve, 200, "still waiting")),
    ]);
    assert.notEqual(error, "still waiting");
    assert.equal(accountDeleteErrorMessage(error), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);

    renew("late");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(requests, 0);
  });
});

describe("one user lookup per page load (#879)", () => {
  it("shares one request between the account check and everyone who needs the user id", async () => {
    const calls: string[] = [];
    globalThis.fetch = async (url) => {
      calls.push(String(url).replace(/.*\/api/, ""));
      return Response.json({ userId: 7, email: null, displayName: "Ada" });
    };
    setAccessToken("token");

    const [profile, telemetryId, pageId] = await Promise.all([getAccountProfile(), getCurrentUserId(), getCurrentUserId()]);
    assert.deepEqual([profile.userId, telemetryId, pageId], [7, 7, 7]);
    assert.deepEqual(calls, ["/account"]);
  });

  it("does not remember a failure: the id is null and the next call asks again", async () => {
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return calls === 1
        ? Response.json({ error: "down" }, { status: 503 })
        : Response.json({ userId: 7, email: null, displayName: "Ada" });
    };
    setAccessToken("token");

    assert.equal(await getCurrentUserId(), null);
    assert.equal(await getCurrentUserId(), 7);
  });

  it("sends nothing without a token", async () => {
    globalThis.fetch = async () => assert.fail("no request expected");
    assert.equal(await getCurrentUserId(), null);
  });

  // Last here: the store has no reset, as a change of account reloads the page.
  it("asks nothing once the account check has stored the profile", async () => {
    globalThis.fetch = async () => assert.fail("no request expected");
    setAccessToken("token");
    accountProfileStore.set({ userId: 9, email: null, displayName: "Ada" });
    assert.equal(await getCurrentUserId(), 9);
  });
});

describe("account profile calls", () => {
  for (const [name, call] of [
    ["loading the profile", getAccountProfile],
    ["saving a name", () => saveDisplayName("Ada")],
  ] as const) {
    it(`${name} gives up on a token renewal that hangs, and sends nothing if the token arrives later`, async () => {
      AbortSignal.timeout = () => realTimeout.call(AbortSignal, 5);
      let requests = 0;
      globalThis.fetch = async () => {
        requests += 1;
        return Response.json({ userId: 7, email: null, displayName: "Ada" });
      };
      let renew: (token: string) => void = () => {};
      setAccessTokenProvider(() => new Promise((resolve) => (renew = resolve)));

      const error = await Promise.race([
        call().then(() => null, (reason: unknown) => reason),
        new Promise((resolve) => setTimeout(resolve, 200, "still waiting")),
      ]);
      renew("late");
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal((error as Error).name, "TimeoutError");
      assert.equal(requests, 0);
    });
  }

  it("wait out a cold server start before giving up (#746)", async () => {
    const waits: number[] = [];
    AbortSignal.timeout = (ms) => {
      waits.push(ms);
      return new AbortController().signal;
    };
    globalThis.fetch = async () => Response.json({ userId: 7, email: null, displayName: "Ada" });
    setAccessToken("token");

    assert.equal((await getAccountProfile()).displayName, "Ada");
    await saveDisplayName("Ada");
    assert.equal(waits.length, 2);
    for (const ms of waits) assert.ok(ms > 20_500, `${ms} ms is shorter than the slowest start seen`);
  });
});
