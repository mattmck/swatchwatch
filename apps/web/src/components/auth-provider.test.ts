import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

/** What the static export's HTML holds in a build with sign-in configured (tenant and app are made up). */
let render: (pathname: string, children: ReactNode) => string;
let headerButton: ReactNode;
let largeButton: ReactNode;

before(async () => {
  // MSAL opens a channel to its other tabs; without this it would keep the test process alive.
  const NodeChannel = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class extends NodeChannel {
    constructor(name: string) {
      super(name);
      (this as unknown as { unref(): void }).unref();
    }
  };
  process.env.NEXT_PUBLIC_B2C_TENANT = "sometenant";
  process.env.NEXT_PUBLIC_B2C_TENANT_ID = "11111111-2222-4333-8444-555555555555";
  process.env.NEXT_PUBLIC_B2C_CLIENT_ID = "99999999-2222-4333-8444-555555555555";
  process.env.NEXT_PUBLIC_B2C_SIGNUP_SIGNIN_POLICY = "signin";
  process.env.NEXT_PUBLIC_AUTH_DEV_BYPASS = "false";
  const { AuthProvider } = await import("./auth-provider");
  const { MarketingAuthButton } = await import("./marketing-auth-button");
  const { MarketingSignInLink } = await import("./marketing-sign-in-link");
  headerButton = createElement(MarketingAuthButton);
  largeButton = createElement(MarketingSignInLink);
  render = (pathname, children) =>
    renderToString(createElement(PathnameContext.Provider, { value: pathname }, createElement(AuthProvider, null, children)));
});

describe("a page's HTML before the sign-in library has started", () => {
  for (const path of ["/", "/privacy/", "/terms/", "/w/", "/l/", "/an-address-that-does-not-exist"]) {
    it(`${path} carries its content`, () => {
      const html = render(path, createElement("h1", null, "The headline"));
      assert.match(html, /The headline/);
      assert.doesNotMatch(html, /Loading SwatchWatch/);
    });
  }

  for (const path of ["/dashboard/", "/account/", "/polishes/", "/rapid-add/", "/admin/"]) {
    it(`${path} carries nothing of the page`, () => {
      const html = render(path, createElement("h1", null, "Private"));
      assert.doesNotMatch(html, /Private/);
      assert.match(html, /Loading SwatchWatch/);
    });
  }

  it("does not offer Sign In or Open App before it is known which one is right", () => {
    const html = render("/", headerButton);
    assert.doesNotMatch(html, /Sign In|Open App/);
    assert.match(html, /data-testid="auth-button-placeholder"/);
  });

  it("keeps the landing page's large button working, without words, until then", () => {
    const html = render("/", largeButton);
    assert.doesNotMatch(html, /Sign In|>Open App/);
    assert.match(html, /<a[^>]*href="\/dashboard\/?"/);
    assert.match(html, /aria-label="Open SwatchWatch"/);
  });
});
