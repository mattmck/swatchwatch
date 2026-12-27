import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { USER_FEATURE_NAMES, allUserFeatures, type UserFeatures } from "swatchwatch-shared";
import {
  ADMIN_NAV_ITEMS,
  APP_NAV_ITEMS,
  COLLECTION_HREF,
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

const ALL_ON = allUserFeatures(true);
const ALL_OFF = allUserFeatures(false);

describe("appNavItems", () => {
  const ids = (isAdmin: boolean, features: UserFeatures) => appNavItems(isAdmin, features).map((item) => item.id);

  it("shows only the beta's links with every feature off", () => {
    const beta = ["dashboard", "polishes", "rapid-add", "search"];
    assert.deepEqual(ids(false, ALL_OFF), beta);
    assert.deepEqual(ids(true, ALL_OFF), [...beta, "admin"]);
  });

  it("shows every link with every feature on, Admin only to admins and at the end", () => {
    const all = APP_NAV_ITEMS.map((item) => item.id);
    assert.deepEqual(ids(false, ALL_ON), all);
    assert.deepEqual(ids(true, ALL_ON), [...all, "admin"]);
  });

  it("each feature takes out its own link and no other", () => {
    const linkOf = { looks: "looks", trendingLooks: null, photoMatch: "match", gapMap: "gaps", maniLog: "manis", stats: null, manualAdd: "new", inventoryMode: null };
    for (const name of USER_FEATURE_NAMES) {
      assert.deepEqual(
        ids(false, { ...ALL_ON, [name]: false }),
        ids(false, ALL_ON).filter((id) => id !== linkOf[name]),
        name
      );
    }
  });
});

describe("splitPhoneNav", () => {
  for (const on of [false, true]) {
    for (const isAdmin of [false, true]) {
      it(`pins only Rapid Add and loses no link (features ${on}, admin ${isAdmin})`, () => {
        const items = appNavItems(isAdmin, allUserFeatures(on));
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
  const items = appNavItems(true, ALL_ON);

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
    const betaItems = appNavItems(false, ALL_OFF);
    assert.equal(activeNavHref(betaItems, "/polishes/new/"), COLLECTION_HREF);
    assert.equal(activeNavHref(betaItems, "/manis/"), null);
  });

  it("does not match a link that is only a prefix of another word", () => {
    assert.equal(activeNavHref(items, "/polishes-archive"), null);
    assert.equal(activeNavHref(items, "/"), null);
  });
});
