import { before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { createElement, type ReactNode } from "react";
import { renderToString } from "react-dom/server";
import { LayoutRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { PathnameContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime";

/** What the static export's HTML holds in a build with sign-in configured (tenant and app are made up). */
let render: (folder: string, children: ReactNode, pathname?: string) => string;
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
  render = (folder, children, pathname = "/") => {
    // What Next gives a component of the root layout: the page it is showing, whatever the address says.
    const parentTree = ["", { children: [folder, { children: ["__PAGE__", {}] }] }];
    const page = createElement(LayoutRouterContext.Provider, { value: { parentTree } as never }, createElement(AuthProvider, null, children));
    return renderToString(createElement(PathnameContext.Provider, { value: pathname }, page));
  };
});

describe("a page's HTML before the sign-in library has started", () => {
  for (const folder of ["(marketing)", "w", "l"]) {
    it(`a page in ${folder} carries its content`, () => {
      const html = render(folder, createElement("h1", null, "The headline"));
      assert.match(html, /The headline/);
      assert.doesNotMatch(html, /Loading SwatchWatch/);
    });
  }

  for (const folder of ["(app)", "(admin)", "rapid-add"]) {
    it(`a page in ${folder} carries nothing of the page`, () => {
      const html = render(folder, createElement("h1", null, "Private"));
      assert.doesNotMatch(html, /Private/);
      assert.match(html, /Loading SwatchWatch/);
    });
  }

  it("goes by the page that was sent, not by the address", () => {
    // The host sends the landing page for an address that does not exist, and the dashboard for these spellings.
    assert.match(render("(marketing)", "The landing page", "/nope"), /The landing page/);
    for (const address of ["/dashboard/index.html", "/dashboard//", "/%64ashboard/"]) {
      assert.doesNotMatch(render("(app)", "Private", address), /Private/, address);
    }
  });

  it("does not offer Sign In or Open App before it is known which one is right", () => {
    const html = render("(marketing)", headerButton);
    assert.doesNotMatch(html, /Sign In|Open App/);
    assert.match(html, /data-testid="auth-button-placeholder"/);
  });

  it("keeps the landing page's large button working, without words, until then", () => {
    const html = render("(marketing)", largeButton);
    assert.doesNotMatch(html, /Sign In|>Open App/);
    assert.match(html, /<a[^>]*href="\/dashboard\/?"/);
    assert.match(html, /aria-label="Open SwatchWatch"/);
  });
});
