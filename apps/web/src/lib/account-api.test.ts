import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAccountProfile, saveDisplayName } from "./account-api";
import { setAccessToken } from "./auth-token";

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
  setAccessToken(null);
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
