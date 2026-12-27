import { afterEach, it, mock } from "node:test";
import assert from "node:assert/strict";
import { allUserFeatures } from "swatchwatch-shared";
import { getUserFeatures } from "./api";
import { getAccessToken, setAccessToken, setAccessTokenProvider } from "./auth-token";
import { createAccessTokenProvider } from "./token-renewal";

/** The features request with an expired session: the real token path, with only MSAL and the network replaced. */

afterEach(() => {
  setAccessTokenProvider(null);
  setAccessToken(null);
  mock.restoreAll();
});

function expiredSession() {
  const acquireInteractive = mock.fn(async () => {});
  setAccessToken("expired");
  setAccessTokenProvider(
    createAccessTokenProvider({
      acquireSilent: async () => {
        throw new Error("interaction_required");
      },
      acquireInteractive,
      claimRedirect: () => true,
    })
  );
  const fetched = mock.method(globalThis, "fetch", async () => Response.json({ features: allUserFeatures(false) }));
  return { signIns: acquireInteractive.mock, fetches: fetched.mock };
}

it("the timer's request is no answer: no sign-in, no request as a stranger, and the page stays open", async () => {
  const { signIns, fetches } = expiredSession();
  await assert.rejects(getUserFeatures({ interactive: false }), /No access token/);
  assert.equal(signIns.callCount(), 0);
  assert.equal(fetches.callCount(), 0);
  assert.equal(getAccessToken(), "expired");
});

it("asked for by a person, it goes to the sign-in", async () => {
  const { signIns, fetches } = expiredSession();
  await assert.rejects(getUserFeatures({ interactive: true }), /No access token/);
  assert.equal(signIns.callCount(), 1);
  assert.equal(fetches.callCount(), 0);
});
