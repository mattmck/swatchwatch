import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { guardScreen, isSignInStartFailure } from "./auth-screen";

const screen = (starting: boolean, hasAccount: boolean, hasApiToken: boolean) =>
  guardScreen({ starting, hasAccount, hasApiToken });

describe("guardScreen", () => {
  it("opens the app for a signed-in person, even while the library is still busy", () => {
    assert.equal(screen(false, true, true), "app");
    assert.equal(screen(true, true, true), "app");
  });

  it("never shows a sign-in card before startup has finished", () => {
    assert.equal(screen(true, false, false), "loading");
    assert.equal(screen(true, true, false), "loading");
  });

  it("tells a lapsed session apart from a signed-out visitor", () => {
    assert.equal(screen(false, false, false), "sign-in");
    assert.equal(screen(false, true, false), "sign-in-again");
  });

  it("asks a visitor with no account to sign in, whatever the token store says", () => {
    assert.equal(screen(false, false, true), "sign-in");
  });
});

describe("isSignInStartFailure", () => {
  it("is quiet about Back and a second tap", () => {
    assert.equal(isSignInStartFailure({ errorCode: "user_cancelled" }), false);
    assert.equal(isSignInStartFailure({ errorCode: "interaction_in_progress" }), false);
  });

  it("reports everything else", () => {
    assert.equal(isSignInStartFailure({ errorCode: "endpoints_resolution_error" }), true);
    assert.equal(isSignInStartFailure(new TypeError("Failed to fetch")), true);
    assert.equal(isSignInStartFailure(undefined), true);
  });
});
