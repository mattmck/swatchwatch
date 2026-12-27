import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  createLookShare,
  enableWishlistShare,
  getWishlistShare,
  listLookShares,
  renameLookShare,
  renameWishlistShare,
  revokeLookShare,
  revokeWishlistShare,
  rotateWishlistShare,
} from "./api";
import { setAccessToken, setAccessTokenProvider } from "./auth-token";

const realFetch = globalThis.fetch;
const realTimeout = AbortSignal.timeout;

afterEach(() => {
  globalThis.fetch = realFetch;
  AbortSignal.timeout = realTimeout;
  setAccessTokenProvider(null);
  setAccessToken(null);
});

const CALLS: [string, () => Promise<unknown>, string][] = [
  ["reading the wishlist link", getWishlistShare, "GET wishlist-share"],
  ["sharing the wishlist", () => enableWishlistShare({}), "POST wishlist-share"],
  ["renaming the wishlist link", () => renameWishlistShare({ displayName: "Ada" }), "PATCH wishlist-share"],
  ["replacing the wishlist link", rotateWishlistShare, "POST wishlist-share/rotate"],
  ["turning the wishlist link off", revokeWishlistShare, "DELETE wishlist-share"],
  ["listing the look links", listLookShares, "GET look-share"],
  ["sharing a look", () => createLookShare({ lookKey: "a:1" }), "POST look-share"],
  ["renaming a look link", () => renameLookShare({ lookKey: "a:1", displayName: "Ada" }), "PATCH look-share"],
  ["turning a look link off", () => revokeLookShare("a:1"), "DELETE look-share?key=a%3A1"],
];

describe("the owner's share requests", () => {
  for (const [name, call, request] of CALLS) {
    it(`${name} is one signed-in request with a time limit`, async () => {
      const sent: string[] = [];
      globalThis.fetch = async (url, init) => {
        sent.push(`${init?.method ?? "GET"} ${String(url).replace(/.*\/api\//, "")}`);
        assert.equal(new Headers(init?.headers).get("authorization"), "Bearer token");
        assert.ok(init?.signal);
        return Response.json({});
      };
      setAccessToken("token");
      await call();
      assert.deepEqual(sent, [request]);
    });

    it(`${name} gives up on a sign-in renewal that hangs, and sends nothing if it arrives later (#936)`, async () => {
      AbortSignal.timeout = () => realTimeout.call(AbortSignal, 5);
      let requests = 0;
      globalThis.fetch = async () => {
        requests += 1;
        return Response.json({});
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
});
