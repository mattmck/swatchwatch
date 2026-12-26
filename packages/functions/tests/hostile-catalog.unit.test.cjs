/** What a broken or hostile store can send: titles no pattern should have to read, and NUL characters. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { parseBrandStoreTitle, parseRetailerTitle } = require("../dist/lib/connectors/retailer-title");
const { stripRetailerExclusiveSuffix } = require("../dist/lib/connectors/shopify-title");
const { classifyIngestedProduct, MAX_PRODUCT_TITLE_LENGTH } = require("../dist/lib/product-category");
const { storableJson } = require("../dist/lib/ingestion-repo");

describe("over-long titles", () => {
  // Digits made the size pattern take 10 s at 4,000 characters, spaces the PPU one 16 s at 100,000.
  const hostile = [`OPI - ${"1".repeat(100_000)}`, `OPI - Foxy${" ".repeat(100_000)}x`];

  it("are refused by every gate and parser without reading them", () => {
    const start = performance.now();
    for (const title of hostile) {
      assert.equal(parseRetailerTitle(title, "OPI"), null);
      assert.equal(parseBrandStoreTitle(title, "OPI"), null);
      assert.equal(classifyIngestedProduct({ title, productType: "Nail Polish", tags: ["nail polish"] }).accept, false);
      assert.equal(stripRetailerExclusiveSuffix(title), title);
    }
    assert.equal(gateShopifyProduct({ id: 1, title: hostile[0], product_type: "Nail Polish", tags: [] }, "OrlyShopify").accept, false);
    assert.ok(performance.now() - start < 1000, "no pattern ran over the whole title");
  });

  it("a title at the limit is still read", () => {
    const title = `OPI - ${"Foxy ".repeat(60)}`.slice(0, MAX_PRODUCT_TITLE_LENGTH - 1) + "x";
    assert.equal(title.length, MAX_PRODUCT_TITLE_LENGTH);
    assert.notEqual(parseRetailerTitle(title, "OPI"), null);
    assert.equal(classifyIngestedProduct({ title, productType: "Nail Polish", tags: [] }).accept, true);
  });
});

describe("storableJson", () => {
  it("takes NUL characters and half surrogate pairs out of every string and leaves the rest alone", () => {
    const dirty = { name: "Fo\u0000xy", tags: ["a\u0000", "b\uD83D", "\uD83D\uDC85"], nested: { n: 1, none: null }, text: "C:\\u0000 written out" };
    assert.deepEqual(storableJson(dirty), { name: "Foxy", tags: ["a", "b", "\uD83D\uDC85"], nested: { n: 1, none: null }, text: "C:\\u0000 written out" });
  });

  it("returns a clean value as it is", () => {
    const clean = { name: "Foxy" };
    assert.equal(storableJson(clean), clean);
    assert.equal(storableJson(undefined), undefined);
  });
});
