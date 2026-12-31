import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { guardScreen, isSignInStartFailure, isPublicPage, isSignInResponse, FINISHING_SIGN_IN_ATTRIBUTE, FINISHING_SIGN_IN_SCRIPT } from "./auth-screen";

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

describe("isPublicPage", () => {
  it("knows the folders of src/app that need no account; anything else waits for sign-in", () => {
    for (const folder of ["(marketing)", "w", "l", "unsubscribe", "join"]) assert.equal(isPublicPage(folder), true, folder);
    for (const folder of ["(app)", "(admin)", "rapid-add", "/_not-found", "", null]) assert.equal(isPublicPage(folder), false, String(folder));
  });
});

describe("isSignInResponse", () => {
  it("recognises the address the sign-in page sends people back to", () => {
    assert.equal(isSignInResponse("#code=0.AX&client_info=x&state=y"), true);
    assert.equal(isSignInResponse("#error=access_denied&error_description=x&state=y"), true);
    for (const hash of ["", "#main-content", "#state=y", "#code=1", "#promo-code=1&state=y"]) assert.equal(isSignInResponse(hash), false, hash);
  });
});

describe("the landing page's HTML on the way back from signing in", () => {
  const covered = (hash: string): boolean => {
    const set: string[] = [];
    const document = { documentElement: { setAttribute: (name: string) => set.push(name) } };
    new Function("location", "document", FINISHING_SIGN_IN_SCRIPT)({ hash }, document);
    return set.includes(FINISHING_SIGN_IN_ATTRIBUTE);
  };

  it("is covered before it is drawn, and only then", () => {
    assert.equal(covered("#code=0.AX&client_info=x&state=y"), true);
    assert.equal(covered(""), false);
    assert.equal(covered("#main-content"), false);
  });
});
