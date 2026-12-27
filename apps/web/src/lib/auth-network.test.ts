import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { SIGN_IN_HOST_TIMEOUT_MS, signInNetworkClient } from "./auth-network";
import { isOfflineRenewalFailure } from "./offline";

const TOKEN_URL = "https://signin.example/token";
const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
});

/** Makes every time limit run out after 5 ms; returns the limits that were asked for. */
function shortLimits(): number[] {
  const asked: number[] = [];
  AbortSignal.timeout = (ms) => {
    asked.push(ms);
    return realTimeout.call(AbortSignal, 5);
  };
  return asked;
}

const neverAnswers: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)));

const outcome = (call: Promise<unknown>) =>
  Promise.race([
    call.then(() => "answered", (error: unknown) => error),
    new Promise((resolve) => setTimeout(resolve, 200, "still waiting")),
  ]);

describe("signInNetworkClient", () => {
  for (const [name, send] of [
    ["a token renewal", () => signInNetworkClient.sendPostRequestAsync(TOKEN_URL, { body: "grant_type=refresh_token" })],
    ["the sign-in host's address list", () => signInNetworkClient.sendGetRequestAsync(TOKEN_URL)],
  ] as const) {
    it(`gives up on ${name} that is never answered, as a network failure and without a second try`, async () => {
      const asked = shortLimits();
      let requests = 0;
      globalThis.fetch = (url, init) => {
        requests += 1;
        return neverAnswers(url, init);
      };
      const error = await outcome(send());
      assert.notEqual(error, "still waiting");
      // A network failure keeps the session: only other failures send the person to sign-in.
      assert.equal(isOfflineRenewalFailure(error, false), true);
      assert.equal(requests, 1);
      assert.deepEqual(asked, [SIGN_IN_HOST_TIMEOUT_MS]);
    });
  }

  it("gives up on an answer that starts and never finishes", async () => {
    shortLimits();
    globalThis.fetch = async (_url, init) =>
      new Response(
        new ReadableStream({
          start: (controller) =>
            init?.signal?.addEventListener("abort", () => controller.error(init.signal?.reason)),
        }),
      );
    const error = await outcome(signInNetworkClient.sendPostRequestAsync(TOKEN_URL));
    assert.equal(isOfflineRenewalFailure(error, false), true);
  });

  it("sends the request as given and passes a refusal on, so an expired session still asks for a sign-in", async () => {
    const sent: { url: string; init?: RequestInit }[] = [];
    globalThis.fetch = async (url, init) => {
      sent.push({ url: String(url), init });
      return Response.json({ error: "invalid_grant" }, { status: 400, headers: { "X-Ms-Request-Id": "r1" } });
    };
    const response = await signInNetworkClient.sendPostRequestAsync(TOKEN_URL, {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "grant_type=refresh_token",
    });
    assert.equal(response.status, 400);
    assert.deepEqual(response.body, { error: "invalid_grant" });
    assert.equal(response.headers["x-ms-request-id"], "r1");
    assert.equal(sent.length, 1);
    assert.equal(sent[0].init?.method, "POST");
    assert.equal(sent[0].init?.body, "grant_type=refresh_token");
    assert.equal(new Headers(sent[0].init?.headers).get("content-type"), "application/x-www-form-urlencoded");
  });

  it("tries a token request once more when the connection drops", async () => {
    let requests = 0;
    globalThis.fetch = async () => {
      requests += 1;
      if (requests === 1) throw new TypeError("Failed to fetch");
      return Response.json({ access_token: "t" });
    };
    assert.deepEqual((await signInNetworkClient.sendPostRequestAsync(TOKEN_URL)).body, { access_token: "t" });
    assert.equal(requests, 2);
  });

  it("does not call an unreadable answer a network failure", async () => {
    globalThis.fetch = async () => new Response("<html>");
    const error = await outcome(signInNetworkClient.sendGetRequestAsync(TOKEN_URL));
    assert.equal(isOfflineRenewalFailure(error, false), false);
  });
});
