import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COLOR_FAMILIES } from "../color/color-family";
import { parseColorFamilyParam, parseProductCategoryParam, toggleInOrder } from "./filter-params";

describe("parseColorFamilyParam", () => {
  it("returns [] for a missing or empty value", () => {
    assert.deepEqual(parseColorFamilyParam(null), []);
    assert.deepEqual(parseColorFamilyParam(undefined), []);
    assert.deepEqual(parseColorFamilyParam(""), []);
    assert.deepEqual(parseColorFamilyParam(" , "), []);
  });

  it("normalizes case, whitespace, duplicates and order; reads gray as grey", () => {
    assert.deepEqual(parseColorFamilyParam(" Pink,red,RED, gray "), ["red", "pink", "grey"]);
  });

  it("drops unknown families instead of failing", () => {
    assert.deepEqual(parseColorFamilyParam("mauve,teal,<script>"), ["teal"]);
  });
});

describe("parseProductCategoryParam", () => {
  it("reads the spellings the API reads, in canonical order, and drops the rest", () => {
    assert.deepEqual(parseProductCategoryParam("topper, COLOR,color"), ["color", "topper"]);
    assert.deepEqual(parseProductCategoryParam("top-coat,base coat"), parseProductCategoryParam("top_coat,base_coat"));
    assert.deepEqual(parseProductCategoryParam("topcoat"), ["top_coat"]);
    for (const none of [null, undefined, "", "<script>"]) assert.deepEqual(parseProductCategoryParam(none), []);
  });
});

it("toggleInOrder adds or removes one, and keeps the order", () => {
  assert.deepEqual(toggleInOrder(["pink"], "red", COLOR_FAMILIES), ["red", "pink"]);
  assert.deepEqual(toggleInOrder(["red", "pink"], "red", COLOR_FAMILIES), ["pink"]);
});
