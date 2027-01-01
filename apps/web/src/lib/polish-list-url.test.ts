import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  countActiveFilters,
  DEFAULT_LIST_STATE,
  buildPolishesListQueryString,
  canFilterByPlace,
  chosenPreset,
  clampPageAfterLoad,
  hasActiveFilters,
  canHoldOwned,
  listsPlacedOnly,
  listsSelectableOnly,
  normalizeStatuses,
  parsePolishesListState,
  parseStatusesParam,
  pickListOf,
  sameFilters,
  statusFilterSummary,
  statusPresetFor,
  statusesForPreset,
  toApiFilters,
  toggleStatus,
} from "./polish-list-url";
import { POLISH_STATUS_LABELS } from "./inventory-status";
import type { PolishStatus } from "swatchwatch-shared";

const qs = (value: string) => new URLSearchParams(value);

describe("normalizeStatuses", () => {
  it("dedupes, lowercases, drops unknown values and sorts canonically", () => {
    assert.deepEqual(normalizeStatuses(["archived", " Owned ", "owned", "bogus", ""]), ["owned", "archived"]);
    assert.deepEqual(normalizeStatuses([]), []);
  });
});

describe("parseStatusesParam", () => {
  it("reads the status list", () => {
    assert.deepEqual(parseStatusesParam(qs("status=destash,owned")), ["owned", "destash"]);
    assert.deepEqual(parseStatusesParam(qs("status=")), []);
  });

  it("maps the legacy availability / avail params", () => {
    assert.deepEqual(parseStatusesParam(qs("availability=wishlist")), ["wishlist"]);
    assert.deepEqual(parseStatusesParam(qs("avail=owned")), ["owned"]);
    assert.deepEqual(parseStatusesParam(qs("availability=all")), []);
  });

  it("maps the legacy scope / all params to owned", () => {
    assert.deepEqual(parseStatusesParam(qs("scope=collection")), ["owned"]);
    assert.deepEqual(parseStatusesParam(qs("all=0")), ["owned"]);
    assert.deepEqual(parseStatusesParam(qs("all=false")), ["owned"]);
    assert.deepEqual(parseStatusesParam(qs("scope=all")), []);
    assert.deepEqual(parseStatusesParam(qs("all=1")), []);
  });

  it("prefers status over the legacy params", () => {
    assert.deepEqual(parseStatusesParam(qs("status=archived&scope=collection&availability=wishlist")), ["archived"]);
  });
});

describe("parsePolishesListState / buildPolishesListQueryString", () => {
  it("defaults for an empty URL and writes nothing back", () => {
    const state = parsePolishesListState(qs(""));
    assert.deepEqual(state, DEFAULT_LIST_STATE);
    assert.equal(buildPolishesListQueryString(state), "");
  });

  it("round-trips every field", () => {
    const query = "q=red&status=owned%2Cdestash&untried=1&tone=warm&finish=shimmer&family=red%2Cpink&category=color%2Ctopper&place=31&sort=status&dir=desc&page=3&pageSize=50";
    const state = parsePolishesListState(qs(query));
    assert.deepEqual(state, {
      search: "red",
      statuses: ["owned", "destash"],
      untried: true,
      toneFilter: "warm",
      finishFilter: "shimmer",
      familyFilter: "red,pink",
      categoryFilter: "color,topper",
      placeFilter: "31",
      sortKey: "status",
      sortDirection: "desc",
      page: 3,
      pageSize: 50,
    });
    assert.equal(buildPolishesListQueryString(state), query);
  });

  it("keeps a place by its id, or the polishes that live nowhere, and drops anything else (#1117)", () => {
    assert.equal(buildPolishesListQueryString(parsePolishesListState(qs("status=owned&place=none"))), "status=owned&place=none");
    assert.equal(parsePolishesListState(qs("place=Bin%203")).placeFilter, "");
    assert.equal(toApiFilters({ ...DEFAULT_LIST_STATE, placeFilter: "31" }).place, "31");
    assert.equal("place" in toApiFilters(DEFAULT_LIST_STATE), false);
    assert.equal(countActiveFilters({ ...DEFAULT_LIST_STATE, placeFilter: "none" }), 1);
    assert.equal(hasActiveFilters({ ...DEFAULT_LIST_STATE, placeFilter: "31" }), true);
    assert.equal(sameFilters(DEFAULT_LIST_STATE, { ...DEFAULT_LIST_STATE, placeFilter: "31" }), false);
  });

  it("canonicalizes legacy links to status (never writes scope/availability)", () => {
    const state = parsePolishesListState(qs("scope=collection&availability=owned&page=2"));
    assert.equal(buildPolishesListQueryString(state), "status=owned&page=2");
  });

  it("falls back on invalid values", () => {
    const state = parsePolishesListState(qs("untried=maybe&tone=hot&sort=rating&page=-4&pageSize=7&finish=all"));
    assert.equal(state.untried, false);
    assert.equal(state.toneFilter, "all");
    assert.equal(state.sortKey, "name");
    assert.equal(state.page, 1);
    assert.equal(state.pageSize, 25);
    assert.equal(state.finishFilter, "all");
  });

  it("accepts untried=true", () => {
    assert.equal(parsePolishesListState(qs("untried=true")).untried, true);
  });
});

describe("status presets", () => {
  it("recognizes the presets", () => {
    assert.equal(statusPresetFor([]), "all");
    assert.equal(statusPresetFor(["owned"]), "collection");
    assert.equal(statusPresetFor(["wishlist"]), "wishlist");
    assert.equal(statusPresetFor(["owned", "destash"]), "custom");
    assert.equal(statusPresetFor(["archived"]), "custom");
  });

  it("maps presets back to statuses", () => {
    assert.deepEqual(statusesForPreset("all", ["owned"]), []);
    assert.deepEqual(statusesForPreset("collection"), ["owned"]);
    assert.deepEqual(statusesForPreset("wishlist"), ["wishlist"]);
    assert.deepEqual(statusesForPreset("custom", ["archived", "owned"]), ["owned", "archived"]);
  });
});

describe("toggleStatus", () => {
  it("adds and removes while keeping canonical order", () => {
    assert.deepEqual(toggleStatus(["archived"], "owned", true), ["owned", "archived"]);
    assert.deepEqual(toggleStatus(["owned", "archived"], "owned", false), ["archived"]);
    assert.deepEqual(toggleStatus(["owned"], "owned", true), ["owned"]);
    assert.deepEqual(toggleStatus([], "wishlist", false), []);
  });
});

describe("hasActiveFilters / sameFilters", () => {
  it("counts status and untried as filters", () => {
    assert.equal(hasActiveFilters(DEFAULT_LIST_STATE), false);
    assert.equal(hasActiveFilters({ ...DEFAULT_LIST_STATE, statuses: ["owned"] }), true);
    assert.equal(hasActiveFilters({ ...DEFAULT_LIST_STATE, untried: true }), true);
    assert.equal(hasActiveFilters({ ...DEFAULT_LIST_STATE, search: "  " }), false);
  });

  it("ignores paging when comparing filters", () => {
    assert.equal(sameFilters(DEFAULT_LIST_STATE, { ...DEFAULT_LIST_STATE, page: 4, pageSize: 50 }), true);
    assert.equal(sameFilters(DEFAULT_LIST_STATE, { ...DEFAULT_LIST_STATE, statuses: ["owned"] }), false);
    assert.equal(sameFilters(DEFAULT_LIST_STATE, { ...DEFAULT_LIST_STATE, untried: true }), false);
  });
});

describe("toApiFilters", () => {
  it("sends only status/untried for ownership (no scope/availability)", () => {
    const filters = toApiFilters({
      ...DEFAULT_LIST_STATE,
      search: "  ruby ",
      statuses: ["destash", "owned"],
      untried: true,
      finishFilter: "creme",
      sortKey: "brand",
      sortDirection: "desc",
    });
    assert.deepEqual(filters, {
      search: "ruby",
      finish: "creme",
      status: ["owned", "destash"],
      untried: true,
      sortBy: "brand",
      sortOrder: "desc",
    });
    assert.equal("scope" in filters, false);
    assert.equal("availability" in filters, false);
  });

  it("omits empty filters", () => {
    const filters = toApiFilters(DEFAULT_LIST_STATE);
    assert.equal(filters.status, undefined);
    assert.equal(filters.untried, undefined);
    assert.equal(filters.search, undefined);
    assert.equal(filters.finish, undefined);
    assert.equal("families" in filters, false);
  });

  it("sends the undertone to the API, and only a chosen one", () => {
    assert.equal(toApiFilters(parsePolishesListState(qs("tone=cool"))).tone, "cool");
    assert.equal("tone" in toApiFilters(DEFAULT_LIST_STATE), false);
  });

  it("sends the product category filter (#349) as categories, canonical and deduped", () => {
    const state = parsePolishesListState(qs("category=topper,bogus,color,topper"));
    assert.equal(state.categoryFilter, "color,topper");
    assert.deepEqual(toApiFilters(state).categories, ["color", "topper"]);
    assert.equal(hasActiveFilters(state), true);
    assert.equal("categories" in toApiFilters(DEFAULT_LIST_STATE), false);
  });

  it("sends the color family filter (#103) as families", () => {
    const state = { ...DEFAULT_LIST_STATE, familyFilter: "pink,red" };
    assert.deepEqual(toApiFilters(state).families, ["red", "pink"]);
    assert.equal(hasActiveFilters(state), true);
  });
});

describe("statusFilterSummary", () => {
  it("summarizes the selection for the trigger label", () => {
    assert.equal(statusFilterSummary([], POLISH_STATUS_LABELS), "Any status");
    assert.equal(statusFilterSummary(["destash"], POLISH_STATUS_LABELS), "Destash");
    assert.equal(statusFilterSummary(["owned", "destash", "archived"], POLISH_STATUS_LABELS), "Owned +2");
  });
});

describe("clampPageAfterLoad (#348)", () => {
  const restored = parsePolishesListState(qs("page=5"));

  it("keeps a URL-restored page on mount, before any data has arrived", () => {
    // Fresh mount: total is still 0 and the first fetch is in flight.
    assert.equal(restored.page, 5);
    assert.equal(
      clampPageAfterLoad({ page: restored.page, total: 0, pageSize: 10, hasLoaded: false, loading: true }),
      null
    );
    // Even if loading were not flagged yet, nothing is known before the first load finishes.
    assert.equal(
      clampPageAfterLoad({ page: restored.page, total: 0, pageSize: 10, hasLoaded: false, loading: false }),
      null
    );
  });

  it("keeps the page while a later fetch is in flight (the total may be stale)", () => {
    assert.equal(clampPageAfterLoad({ page: 5, total: 12, pageSize: 10, hasLoaded: true, loading: true }), null);
  });

  it("keeps the page when it exists once data arrives", () => {
    assert.equal(clampPageAfterLoad({ page: 5, total: 267, pageSize: 10, hasLoaded: true, loading: false }), null);
    assert.equal(clampPageAfterLoad({ page: 3, total: 30, pageSize: 10, hasLoaded: true, loading: false }), null);
  });

  it("clamps to the last page once a real total is known", () => {
    assert.equal(clampPageAfterLoad({ page: 5, total: 25, pageSize: 10, hasLoaded: true, loading: false }), 3);
  });

  it("goes back to page 1 when the loaded result is empty", () => {
    assert.equal(clampPageAfterLoad({ page: 5, total: 0, pageSize: 10, hasLoaded: true, loading: false }), 1);
    assert.equal(clampPageAfterLoad({ page: 1, total: 0, pageSize: 10, hasLoaded: true, loading: false }), null);
  });
});

describe("where polishes can be put (#1117)", () => {
  const list = (statuses: PolishStatus[], placeFilter = "") => ({ statuses, placeFilter });

  it("selects only in a list whose every polish the user has", () => {
    assert.equal(listsPlacedOnly(list(["owned"])), true);
    assert.equal(listsPlacedOnly(list(["owned", "destash"])), true);
    assert.equal(listsPlacedOnly(list([], "31")), true, "a place narrows the whole catalog to them");
    assert.equal(listsPlacedOnly(list([])), false);
    assert.equal(listsPlacedOnly(list(["owned", "wishlist"])), false);
    assert.equal(listsPlacedOnly(list(["archived"])), false);
  });

  it("can be ticked for places, or for a pile of owned ones only (#1130)", () => {
    const both = { storagePlaces: true, looks: true };
    const piles = { storagePlaces: false, looks: true };
    for (const state of [list(["owned"]), list(["owned", "destash"]), list(["destash"]), list([], "31")]) {
      assert.equal(listsSelectableOnly(state, both), true);
      assert.equal(listsSelectableOnly(state, { storagePlaces: true, looks: false }), true);
      assert.equal(listsSelectableOnly(state, { storagePlaces: false, looks: false }), false);
    }
    assert.equal(listsSelectableOnly(list(["owned"]), piles), true);
    for (const state of [list(["owned", "destash"]), list(["destash"]), list([]), list(["wishlist"])]) {
      assert.equal(listsSelectableOnly(state, piles), false);
    }
    assert.deepEqual([list(["owned", "destash"]), list([], "31"), list(["destash"])].map(canHoldOwned), [true, true, false]);
  });

  it("offers the filter wherever one of them can be", () => {
    assert.equal(canFilterByPlace(list([])), true);
    assert.equal(canFilterByPlace(list(["owned", "wishlist"])), true);
    assert.equal(canFilterByPlace(list(["wishlist"])), false);
    assert.equal(canFilterByPlace(list(["archived"])), false);
  });
});

describe("countActiveFilters", () => {
  it("does not count the list switch, and counts everything behind the Filters button", () => {
    assert.equal(countActiveFilters(DEFAULT_LIST_STATE), 0);
    assert.equal(countActiveFilters({ ...DEFAULT_LIST_STATE, statuses: ["owned"] }), 0);
    assert.equal(countActiveFilters({ ...DEFAULT_LIST_STATE, statuses: ["owned", "archived"] }), 1);
    assert.equal(
      countActiveFilters({ ...DEFAULT_LIST_STATE, toneFilter: "warm", familyFilter: "red,pink", categoryFilter: "topper" }),
      3
    );
  });
});

describe("chosenPreset", () => {
  const chosen = (statuses: PolishStatus[], placeFilter = "") => chosenPreset({ statuses, placeFilter });
  it("marks All for everything a place has, and nothing for the same statuses without one", () => {
    assert.equal(chosen(["owned", "destash"], "31"), "all");
    assert.equal(chosen(["owned", "destash"], "none"), "all");
    assert.equal(chosen([], "31"), "all");
    assert.equal(chosen(["owned"], "31"), "collection");
    assert.equal(chosen(["destash"], "31"), "custom");
    assert.equal(chosen(["owned", "destash"]), "custom");
    assert.equal(countActiveFilters({ ...DEFAULT_LIST_STATE, statuses: ["owned", "destash"], placeFilter: "31" }), 1);
  });
});

describe("pickListOf", () => {
  const list = (over: Partial<typeof DEFAULT_LIST_STATE>) => ({ ...DEFAULT_LIST_STATE, statuses: ["owned"] as PolishStatus[], ...over });

  it("is the whole collection without a filter", () => {
    assert.equal(pickListOf(list({}), null), null);
    assert.equal(pickListOf(list({ statuses: [] }), null), null);
    assert.equal(pickListOf(list({ search: "  " }), null), null);
    assert.equal(pickListOf(list({ statuses: ["owned", "wishlist"] }), null), null);
  });

  it("has nothing for a list of what is not owned, filtered or not", () => {
    const scope = { place: undefined, search: false, filters: false };
    assert.deepEqual(pickListOf(list({ statuses: ["wishlist"] }), null), { filters: null, scope: { ...scope, status: "wishlist" } });
    assert.deepEqual(pickListOf(list({ statuses: ["destash"], search: "red" }), null), {
      filters: null,
      scope: { ...scope, status: "destash", search: true },
    });
    assert.deepEqual(pickListOf(list({ statuses: ["wishlist", "archived"] }), null), { filters: null, scope: { ...scope, filters: true } });
  });

  it("asks for the owned polishes that fit every filter, and names them", () => {
    assert.deepEqual(pickListOf(list({ statuses: ["owned", "destash"], placeFilter: "31" }), "Bin 1"), {
      filters: { search: undefined, finish: undefined, status: ["owned"], untried: undefined, sortBy: "name", sortOrder: "asc", place: "31" },
      scope: { place: "Bin 1", search: false, filters: false },
    });
    const { filters, scope } = pickListOf(list({ search: " opi ", familyFilter: "red", untried: true }), null)!;
    assert.deepEqual([filters?.search, filters?.families, filters?.untried], ["opi", ["red"], true]);
    assert.deepEqual(scope, { place: undefined, search: true, filters: true });
    assert.equal(pickListOf(list({ placeFilter: "none" }), "No place")!.scope.place, null);
    assert.equal(pickListOf(list({ placeFilter: "31" }), null)!.scope.place, "this place");
  });
});
