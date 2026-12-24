import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ADMIN_NAV_ITEMS,
  APP_NAV_ITEMS,
  RAPID_ADD_HREF,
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
        "/polishes",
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

describe("appNavItems", () => {
  it("shows the Admin link only to admins, at the end", () => {
    assert.equal(appNavItems(false).some((item) => item.id === "admin"), false);
    const admin = appNavItems(true);
    assert.equal(admin[admin.length - 1].href, "/admin");
    assert.equal(admin.length, APP_NAV_ITEMS.length + 1);
  });
});

describe("splitPhoneNav", () => {
  it("pins only Rapid Add outside the scrolling row", () => {
    const { pinned, scrolling } = splitPhoneNav(appNavItems(false));
    assert.deepEqual(pinned.map((item) => item.id), ["rapid-add"]);
    assert.equal(scrolling.some((item) => item.id === "rapid-add"), false);
  });

  it("loses no link and keeps the display order in the scrolling row", () => {
    const items = appNavItems(true);
    const { pinned, scrolling } = splitPhoneNav(items);
    assert.equal(pinned.length + scrolling.length, items.length);
    assert.deepEqual(
      scrolling.map((item) => item.id),
      items.filter((item) => item.id !== "rapid-add").map((item) => item.id)
    );
  });
});

describe("activeNavHref", () => {
  const items = appNavItems(true);

  it("marks Rapid Add active on its own page, with or without a trailing slash", () => {
    assert.equal(activeNavHref(items, "/rapid-add"), "/rapid-add");
    assert.equal(activeNavHref(items, "/rapid-add/"), "/rapid-add");
  });

  it("prefers the longest matching link", () => {
    assert.equal(activeNavHref(items, "/polishes/"), "/polishes");
    assert.equal(activeNavHref(items, "/polishes/looks/"), "/polishes/looks");
    assert.equal(activeNavHref(items, "/polishes/new/"), "/polishes/new");
    assert.equal(activeNavHref(items, "/polishes/detail/"), "/polishes");
  });

  it("does not match a link that is only a prefix of another word", () => {
    assert.equal(activeNavHref(items, "/polishes-archive"), null);
    assert.equal(activeNavHref(items, "/"), null);
  });
});
