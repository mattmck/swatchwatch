import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAccountProfile, saveDisplayName } from "./account-api";
import { accountProfileStore } from "./account-profile-store";
import { getCurrentUserId } from "./api";
import { setAccessToken } from "./auth-token";

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
  setAccessToken(null);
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
