import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_COLLECTION_VIEW,
  activeFilterCount,
  clearBarFilters,
  collectionViewKey,
  parseCollectionParams,
  polishFiltersKey,
  presetHasPlaces,
  setPreset,
  toPolishFilters,
  toggleInList,
  withoutPlace,
  withoutUntried,
} from "./collection-filters";
import { COLOR_FAMILIES } from "swatchwatch-shared";

describe("collection filters", () => {
  it("default view matches the old Collection query", () => {
    assert.deepEqual(toPolishFilters(DEFAULT_COLLECTION_VIEW), {
      status: ["owned"],
      search: undefined,
      sortBy: "createdAt",
      sortOrder: "desc",
    });
  });

  it("maps family, category, untried and sort to API params", () => {
    const f = toPolishFilters(
      { preset: "owned", untried: true, families: ["red", "pink"], categories: ["topper"], place: "", sort: "brand" },
      "opi",
    );
    assert.deepEqual(f, {
      status: ["owned"],
      untried: true,
      families: ["red", "pink"],
      categories: ["topper"],
      search: "opi",
      sortBy: "brand",
      sortOrder: "asc",
    });
  });

  it("untried is dropped outside the owned preset", () => {
    const f = toPolishFilters({ ...DEFAULT_COLLECTION_VIEW, preset: "wishlist", untried: true });
    assert.equal(f.untried, undefined);
    assert.equal(setPreset({ ...DEFAULT_COLLECTION_VIEW, untried: true }, "wishlist").untried, false);
  });

  it("filter keys are canonical so cached pages never mix sets", () => {
    const a = polishFiltersKey({ status: ["owned"], families: ["red"], sortBy: "name" });
    const b = polishFiltersKey({ sortBy: "name", families: ["red"], status: ["owned"], search: "", categories: [] });
    assert.equal(a, b);
    assert.notEqual(a, polishFiltersKey({ status: ["owned"], families: ["pink"], sortBy: "name" }));
    assert.notEqual(a, polishFiltersKey({ status: ["owned"], families: ["red"], untried: true, sortBy: "name" }));
  });

  it("parses web-style deep link params", () => {
    const v = parseCollectionParams({ family: "gray,Red,nope", untried: "1", category: "top-coat,topper", sort: "brand" });
    assert.deepEqual(v.families, ["red", "grey"]);
    assert.deepEqual(v.categories, ["topper", "top_coat"]);
    assert.equal(v.untried, true);
    assert.equal(v.preset, "owned");
    assert.equal(v.sort, "brand");
    assert.equal(parseCollectionParams({ status: "wishlist", untried: "1" }).untried, false);
    assert.equal(parseCollectionParams({ status: "wishlist" }).preset, "wishlist");
    assert.equal(parseCollectionParams({ sort: "bogus" }).sort, "recent");
    assert.deepEqual(parseCollectionParams({}), DEFAULT_COLLECTION_VIEW);
  });

  it("keeps a place only where every polish is one the user has (#1117)", () => {
    const view = parseCollectionParams({ place: "31" });
    assert.equal(toPolishFilters(view).place, "31");
    assert.equal(activeFilterCount(view), 1);
    assert.equal(clearBarFilters(view).place, "");
    assert.equal(withoutPlace(view).place, "");
    assert.notEqual(collectionViewKey(view), collectionViewKey(DEFAULT_COLLECTION_VIEW));
    assert.equal("place" in toPolishFilters(DEFAULT_COLLECTION_VIEW), false);
    assert.equal(setPreset(view, "wishlist").place, "");
    assert.equal(parseCollectionParams({ status: "wishlist", place: "31" }).place, "");
    assert.equal(parseCollectionParams({ place: "Bin 3" }).place, "");
    assert.deepEqual([presetHasPlaces("owned"), presetHasPlaces("wishlist")], [true, false]);
  });

  it("counts and clears active filters but keeps the status preset", () => {
    const v = { ...DEFAULT_COLLECTION_VIEW, preset: "wishlist" as const, families: ["red" as const], sort: "name" as const };
    assert.equal(activeFilterCount(v), 2);
    assert.deepEqual(clearBarFilters(v), { ...DEFAULT_COLLECTION_VIEW, preset: "wishlist" });
    assert.notEqual(collectionViewKey(v), collectionViewKey(DEFAULT_COLLECTION_VIEW));
  });

  it("toggleInList keeps canonical order", () => {
    assert.deepEqual(toggleInList(["pink"], "red", COLOR_FAMILIES), ["red", "pink"]);
    assert.deepEqual(toggleInList(["red", "pink"], "red", COLOR_FAMILIES), ["pink"]);
  });
});

describe("withoutUntried", () => {
  it("drops only the untried filter", () => {
    const view = parseCollectionParams({ untried: "1", family: "red" });
    assert.equal(view.untried, true);
    assert.deepEqual(withoutUntried(view), { ...view, untried: false });
    const plain = parseCollectionParams({});
    assert.equal(withoutUntried(plain), plain);
  });
});
