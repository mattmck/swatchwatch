/** Nails.INC (#1075): the UK listing of each polish, under the name without its line. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { shopifyStoreShadeName } = require("../dist/lib/connectors/shopify-title");

const SOURCE = "NailsIncShopify";
const product = (title, extra = {}) => ({ id: 1, title, vendor: "Nails.INC", product_type: "Nail Polish", tags: [], variants: [{ title: "Default Title", price: "9.00" }], ...extra });
const kept = (title, extra) => gateShopifyProduct(product(title, extra), SOURCE).accept;
const name = (title) => shopifyStoreShadeName(SOURCE, product(title)) ?? title;

describe("Nails.INC", () => {
  it("reads the UK listing only, because the US one has a dollar price in a shop that reports pounds", () => {
    assert.equal(kept("Heidi – 1-Step Gel It's Topless Nail Polish"), true);
    assert.equal(kept("Heidi – 1-Step Gel It's Topless Nail Polish US", { vendor: "Nails.INC (US)" }), false);
    assert.equal(kept("Blush Crush", { vendor: "INC.redible Cosmetics" }), false);
  });

  it("drops sets, lamp-cured gel and the mani system's top coat", () => {
    assert.equal(kept("Vitamin C 6-Piece Nail Polish Set", { product_type: "Nail Polish Sets" }), false);
    assert.equal(kept("gelLED Nail Polish"), false);
    assert.equal(kept("Top Coat - It's Longevity 2-Step Creatine-Powered Mani System"), false);
    assert.equal(kept("Claudia - It's Longevity 2-Step Creatine-Powered Mani System"), true);
  });

  it("cuts the line and the product from the name", () => {
    for (const [title, expected] of [
      ["Heidi – 1-Step Gel It's Topless Nail Polish", "Heidi"],
      ["Claudia - It's Longevity 2-Step Creatine-Powered Mani System", "Claudia"],
      ["Aria - Jelly Effect 45 Second Speedy Gloss", "Aria"],
      ["In My O-Zone Plant Power Vegan Nail Polish", "In My O-Zone"],
      ["Like a Rolling Stone Marble Effect Nail Polish Topper", "Like a Rolling Stone"],
      ["No Bad Days In Notting Hill  Quick Drying Nail Polish", "No Bad Days In Notting Hill"],
      ["Anti-Social Climber Nail Polish", "Anti-Social Climber"],
      ["Under The Leather Effect Nail Polish", "Under The Leather"],
      ["Hailey Quick Drying Nail Polish", "Hailey Quick Drying"],
      ["Hailey 1-Step Gel It's Topless Nail Polish", "Hailey"],
      ["Better On Top Quick-Drying Top Coat", "Better On Top Quick-Drying Top Coat"],
    ]) {
      assert.equal(name(title), expected);
    }
  });
});
