import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { MsalContext, type IMsalContext } from "@azure/msal-react";
import { InteractionStatus } from "@azure/msal-browser";
import { SignInKnownContext } from "./use-sign-in-known";
import { useAuth } from "./use-auth";

const account = { homeAccountId: "a", name: "Ada", username: "ada@example.com" };

/** Like MSAL with an account in its cache: asking for it before `initialize()` has finished throws. */
function render(started: boolean): string {
  const instance = {
    getActiveAccount: () => {
      if (!started) throw new Error("uninitialized_public_client_application");
      return account;
    },
  };
  const context = {
    instance,
    accounts: started ? [account] : [],
    inProgress: started ? InteractionStatus.None : InteractionStatus.Startup,
  } as unknown as IMsalContext;
  const Who = () => {
    const { isAuthenticated, user } = useAuth();
    return createElement("p", null, `${isAuthenticated} ${user?.name}`);
  };
  return renderToString(
    createElement(
      MsalContext.Provider,
      { value: context },
      createElement(SignInKnownContext.Provider, { value: started }, createElement(Who)),
    ),
  );
}

describe("useAuth on a public page", () => {
  it("does not ask the sign-in library for an account before it has started", () => {
    assert.match(render(false), /false undefined/);
  });

  it("knows the account once it has", () => {
    assert.match(render(true), /true Ada/);
  });
});
