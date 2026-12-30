const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { readSourceSettings } = require("../dist/lib/source-settings");
const { planBrandStoreRejected } = require("../dist/lib/brand-store-rejected");

// Stored listings of dev, 2026-12-29, trimmed.
const dnd = (title, variants) => ({ id: title, title, vendor: "DND Gel", product_type: "Gel Polish", tags: ["DC Color", "woo_import_1"], variants });
const PLATINUM = dnd("DC Platinum -  #181 Mahogany", [{ title: "Default Title", price: "12.00", sku: "DC-181-GO" }]);
const CAT_EYE = dnd("9D Cat Eye Creamy #30 — Korat Stardust", [{ title: "Default Title", price: "12.50", sku: "DC-D-9DCE-30-GO" }]);
const JINX = dnd("Jinx #755", [
  { title: "Gel Polish & Lacquer", price: "12.00", sku: "DND-D-755-COMBO" },
  { title: "Gel Polish Only", price: "10.00", sku: "DND-D-755-GO" },
  { title: "Lacquer Only", price: "8.00", sku: "DND-D-755-LO" },
]);
const GEL_PAIR = dnd("Two Gels", [{ title: "Gel Polish & Lacquer", price: "12.00" }, { title: "Gel Polish Only", price: "10.00" }]);

const kiara = (id, productType, tag) => ({
  id,
  title: "IN BLOOM",
  vendor: "Kiara Sky",
  product_type: productType,
  tags: ["Color_Red", "Finish_Cream", tag],
  variants: [{ title: "Default Title", price: "4.99" }],
});
const KIARA_GEL = kiara("g507", "Gel Polish", "GEL POLISH");
const KIARA_LACQUER = kiara("n507", "Nail Lacquer", "NAIL LACQUER");

const accepts = (product, source, metadata = {}) =>
  gateShopifyProduct(product, source, readSourceSettings(metadata, source)).accept;

describe("gel-only store filter (DND, Kiara Sky)", () => {
  it("drops DND's gel-only products and keeps the ones also sold as lacquer", () => {
    assert.equal(accepts(PLATINUM, "DndShopify"), false);
    assert.equal(accepts(CAT_EYE, "DndShopify"), false);
    assert.equal(accepts(GEL_PAIR, "DndShopify"), false);
    assert.equal(accepts(JINX, "DndShopify"), true);
  });

  it("drops Kiara Sky's gel listing and keeps its lacquer twin", () => {
    assert.equal(accepts(KIARA_GEL, "KiaraSkyShopify"), false);
    assert.equal(accepts(KIARA_LACQUER, "KiaraSkyShopify"), true);
  });

  it("keeps gel when the source includes it", () => {
    assert.equal(accepts(PLATINUM, "DndShopify", { includeGel: true }), true);
    assert.equal(accepts(KIARA_GEL, "KiaraSkyShopify", { includeGel: true }), true);
  });

  it("retires only the shades no store sells as regular polish", () => {
    const listing = (raw, externalProductId) => ({
      externalProductId, externalId: String(raw.id), dataSource: "KiaraSkyShopify", metadata: {}, raw,
    });
    const shade = (shadeId, listings) => ({
      shadeId, brandId: 1, brand: "Kiara Sky", name: "In Bloom", userShade: false, adminEdit: false, holders: 0, listings,
    });
    const plan = planBrandStoreRejected([
      shade(1, [listing(KIARA_GEL, 1)]),
      shade(2, [listing(KIARA_GEL, 2), listing(KIARA_LACQUER, 3)]),
    ]);
    assert.deepEqual(plan.retire.map((entry) => entry.shadeId), [1]);
    assert.deepEqual(plan.partial.map((entry) => entry.shadeId), [2]);
  });
});
