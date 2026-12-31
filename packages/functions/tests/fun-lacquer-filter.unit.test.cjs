const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { readSourceSettings } = require("../dist/lib/source-settings");

const SOURCE = "FunLacquerShopify";
const accepts = (title, productType, metadata = {}) =>
  gateShopifyProduct(
    { id: title, title, vendor: "F.U.N Lacquer", product_type: productType, tags: ["All F.U.N Lacquers"], variants: [{ title: "Default Title", price: "12.50" }] },
    SOURCE,
    readSourceSettings(metadata, SOURCE)
  ).accept;

// Titles and types as the store lists them, 2026-12-30.
describe("F.U.N Lacquer store filter", () => {
  it("drops gel, also when it is typed as nail polish", () => {
    assert.equal(accepts("Harmony Gel Polish", "GEL POLISH"), false);
    assert.equal(accepts("Christmas Tree Gel Polish", "NAIL POLISH"), false);
    assert.equal(accepts("Clear Gel Polish", "HOLO POWDER"), false);
  });

  it("drops loose powders and keeps the clear polish typed as one", () => {
    assert.equal(accepts("Aqua Diamond Holonetic", "HOLO POWDER"), false);
    assert.equal(accepts("Red Carpet", "NAIL POWDER"), false);
    assert.equal(accepts("Clear Nail Polish", "HOLO POWDER"), true);
  });

  it("keeps polish, and gel when the source includes it", () => {
    assert.equal(accepts("Plot Twist", "NAIL POLISH"), true);
    assert.equal(accepts("Harmony Gel Polish", "GEL POLISH", { includeGel: true }), true);
  });
});
