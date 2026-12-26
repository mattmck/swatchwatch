import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_NAV_ITEMS,
  APP_NAV_ITEMS,
  COLLECTION_HREF,
  RAPID_ADD_HREF,
  SHOW_NON_BETA_FEATURES,
  activeNavHref,
  appNavItems,
  splitPhoneNav,
} from "./app-nav";

describe("APP_NAV_ITEMS", () => {
  it("has a Rapid Add link to /rapid-add", () => {
    const rapidAdd = APP_NAV_ITEMS.find((item) => item.id === "rapid-add");
    assert.ok(rapidAdd);
    assert.equal(rapidAdd.href, "/rapid-add");
    assert.equal(rapidAdd.href, RAPID_ADD_HREF);
    assert.equal(rapidAdd.label, "Rapid Add");
  });

  it("puts Rapid Add right after Dashboard and Polishes", () => {
    assert.deepEqual(
      APP_NAV_ITEMS.slice(0, 3).map((item) => item.id),
      ["dashboard", "polishes", "rapid-add"]
    );
  });

  it("keeps every other link", () => {
    assert.deepEqual(
      APP_NAV_ITEMS.map((item) => item.href),
      [
        "/dashboard",
        "/polishes?status=owned",
        "/rapid-add",
        "/polishes/looks",
        "/polishes/search",
        "/polishes/match",
        "/polishes/gaps",
        "/manis",
        "/polishes/new",
      ]
    );
  });

  it("has unique ids and hrefs", () => {
    const all = [...APP_NAV_ITEMS, ...ADMIN_NAV_ITEMS];
    assert.equal(new Set(all.map((item) => item.id)).size, all.length);
    assert.equal(new Set(all.map((item) => item.href)).size, all.length);
  });
});

const BETA_IDS = ["dashboard", "polishes", "rapid-add", "search"];

describe("appNavItems", () => {
  const ids = (isAdmin: boolean, showNonBeta?: boolean) =>
    appNavItems(isAdmin, showNonBeta).map((item) => item.id);

  it("hides everything outside the beta by default", () => {
    assert.equal(SHOW_NON_BETA_FEATURES, false);
    assert.deepEqual(ids(false), BETA_IDS);
    assert.deepEqual(ids(true), [...BETA_IDS, "admin"]);
  });

  it("shows only the beta links with the switch off", () => {
    assert.deepEqual(ids(false, false), BETA_IDS);
    assert.deepEqual(ids(true, false), [...BETA_IDS, "admin"]);
  });

  it("shows every link with the switch on, Admin only to admins and at the end", () => {
    const all = APP_NAV_ITEMS.map((item) => item.id);
    assert.deepEqual(ids(false, true), all);
    assert.deepEqual(ids(true, true), [...all, "admin"]);
  });
});

describe("splitPhoneNav", () => {
  for (const showNonBeta of [false, true]) {
    for (const isAdmin of [false, true]) {
      it(`pins only Rapid Add and loses no link (non-beta ${showNonBeta}, admin ${isAdmin})`, () => {
        const items = appNavItems(isAdmin, showNonBeta);
        const { pinned, scrolling } = splitPhoneNav(items);
        assert.deepEqual(pinned.map((item) => item.id), ["rapid-add"]);
        assert.deepEqual(
          scrolling.map((item) => item.id),
          items.filter((item) => item.id !== "rapid-add").map((item) => item.id)
        );
      });
    }
  }
});

describe("activeNavHref", () => {
  const items = appNavItems(true, true);

  it("marks Rapid Add active on its own page, with or without a trailing slash", () => {
    assert.equal(activeNavHref(items, "/rapid-add"), "/rapid-add");
    assert.equal(activeNavHref(items, "/rapid-add/"), "/rapid-add");
  });

  it("prefers the longest matching link", () => {
    assert.equal(activeNavHref(items, "/polishes/"), COLLECTION_HREF);
    assert.equal(activeNavHref(items, "/polishes/looks/"), "/polishes/looks");
    assert.equal(activeNavHref(items, "/polishes/new/"), "/polishes/new");
    assert.equal(activeNavHref(items, "/polishes/detail/"), COLLECTION_HREF);
  });

  it("falls back to Polishes on a page whose own link is hidden", () => {
    const betaItems = appNavItems(false, false);
    assert.equal(activeNavHref(betaItems, "/polishes/new/"), COLLECTION_HREF);
    assert.equal(activeNavHref(betaItems, "/manis/"), null);
  });

  it("does not match a link that is only a prefix of another word", () => {
    assert.equal(activeNavHref(items, "/polishes-archive"), null);
    assert.equal(activeNavHref(items, "/"), null);
  });
});
