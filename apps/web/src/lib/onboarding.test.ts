import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PolishStatus } from "swatchwatch-shared";
import {
  collectionReadyText,
  CATALOG_SEARCH_HREF,
  GETTING_STARTED_STEPS,
  emptyStateOffersImport,
  polishesEmptyStateKind,
  shouldFocusSearch,
} from "./onboarding";

describe("web step routes", () => {
  it("maps the three ways in to web routes, scanning first", () => {
    assert.deepEqual(
      GETTING_STARTED_STEPS.map((step) => [step.id, step.href]),
      [
        ["scan", "/rapid-add"],
        ["import", "/polishes/import"],
        ["search", CATALOG_SEARCH_HREF],
      ]
    );
  });

  it("links catalog search to every polish with the search box focused", () => {
    const params = new URLSearchParams(CATALOG_SEARCH_HREF.split("?")[1]);
    assert.equal(new URL(CATALOG_SEARCH_HREF, "https://x").pathname, "/polishes");
    assert.equal(shouldFocusSearch(params), true);
  });
});

describe("shouldFocusSearch", () => {
  it("is true only for focus=search", () => {
    assert.equal(shouldFocusSearch(new URLSearchParams("focus=search")), true);
    assert.equal(shouldFocusSearch(new URLSearchParams("focus=other")), false);
    assert.equal(shouldFocusSearch(new URLSearchParams("")), false);
  });
});

describe("polishesEmptyStateKind", () => {
  const base: Parameters<typeof polishesEmptyStateKind>[0] = {
    search: "",
    statuses: [] as PolishStatus[],
    untried: false,
    toneFilter: "all",
    finishFilter: "all",
    familyFilter: "",
  };

  it("explains an empty collection when My Collection has no rows", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["owned"] }), "collection");
  });

  it("explains an empty wishlist", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["wishlist"] }), "wishlist");
  });

  it("covers other status combinations such as destash + archived", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["destash", "archived"] }), "status");
  });

  it("says the filters matched nothing once any non-status filter is on", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["owned"], search: "holo" }), "filtered");
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["owned"], untried: true }), "filtered");
    assert.equal(polishesEmptyStateKind({ ...base, toneFilter: "warm" }), "filtered");
    assert.equal(polishesEmptyStateKind({ ...base, finishFilter: "holo" }), "filtered");
    assert.equal(polishesEmptyStateKind({ ...base, familyFilter: "red" }), "filtered");
    assert.equal(polishesEmptyStateKind({ ...base, categoryFilter: "topper" }), "filtered");
  });

  it("says that a place is empty only when nothing else narrows the list (#1117)", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["owned"], placeFilter: "31" }), "place");
    assert.equal(polishesEmptyStateKind({ ...base, placeFilter: "none" }), "place");
    assert.equal(polishesEmptyStateKind({ ...base, placeFilter: "31", search: "holo" }), "filtered");
  });

  it("ignores a whitespace-only search", () => {
    assert.equal(polishesEmptyStateKind({ ...base, statuses: ["owned"], search: "  " }), "collection");
  });

  it("falls back to an empty catalog when nothing is filtered", () => {
    assert.equal(polishesEmptyStateKind(base), "catalog");
  });
});

describe("emptyStateOffersImport", () => {
  it("is true only for the empty collection, whose empty state has its own Import button", () => {
    assert.equal(emptyStateOffersImport("collection"), true);
    for (const kind of ["wishlist", "status", "filtered", "catalog"] as const) {
      assert.equal(emptyStateOffersImport(kind), false, kind);
    }
  });
});

describe("collectionReadyText", () => {
  it("names only the features that are on", () => {
    const text = (stats: boolean, gapMap: boolean) => collectionReadyText({ stats, gapMap }).split(" now have")[0];
    assert.equal(text(true, true), "Stats, the gap map and Pick for me");
    assert.equal(text(true, false), "Stats and Pick for me");
    assert.equal(text(false, true), "The gap map and Pick for me");
    assert.equal(text(false, false), "Color search and Pick for me");
  });
});
