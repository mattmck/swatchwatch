const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { isOrlyPolish, parseOrlyTitle } = require("../dist/lib/connectors/store-filters/orly");
const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { shopifyStoreShadeName, storeOtherSize } = require("../dist/lib/connectors/shopify-title");

// orlybeauty.com/products.json, fetched 2026-12-26 (1,051 products), trimmed: every untyped product,
// every product rejected for a "kit" tag, and up to two of each other type and verdict.
const ORLY = require("./fixtures/orly-products.json").products;

// Typed "Nail Lacquers", rejected because the "mani-kit-lacquer" tag contains "kit".
const KIT_TAGGED = [
  "Elysian Fields", "Fluidity", "Sea Spray", "Golden Waves", "Wistful Water Lily", "Sea Blossom",
  "Ripple Effect", "Morning Dew", "Don't Be Suspicious", "Embrace Danger", "Beautifully Bizarre",
  "Don't Pop My Balloon", "Bleu Iris", "Parcs & Parasols", "Touch of Magic", "Happy Camper",
  "In The Moonlight", "Red Rock", "It's Brittney, Beach", "Retrograde", "Haute Red", "Naughty",
  "Kiss The Bride", "Vixen", "Rose-Colored Glasses",
];

// No product type that names a polish: raw title → shade name.
const UNTYPED = {
  "Eclipse 001 - FX Magnetic Nail Polish": "Eclipse 001",
  "Heliotrope 001 - ORLY FX Magnetic Nail Polish": "Heliotrope 001",
  "Lyra 001 - ORLY FX Magnetic Nail Polish": "Lyra 001",
  "Sunstone 001 - ORLY FX Magnetic Nail Polish": "Sunstone 001",
  "Iris 001 - ORLY FX Magnetic Nail Polish": "Iris 001",
  "Halcyon 001 - ORLY FX Magnetic Nail Polish": "Halcyon 001",
  "Harry Potter™ Matte Black Polish - Nox": "Nox",
  "Harry Potter™ Magnetic Nail Polish - Aguamenti": "Aguamenti",
  "Harry Potter™ Magnetic Nail Polish - Alohomora": "Alohomora",
  "Harry Potter™ Magnetic Nail Polish - Orchideous": "Orchideous",
  "Harry Potter™ Magnetic Nail Polish - Cauldron Smoke": "Cauldron Smoke",
  "Harry Potter™ Magnetic Nail Polish - Love Potion": "Love Potion",
  "Harry Potter™ Magnetic Nail Polish - Polyjuice Potion™": "Polyjuice Potion",
  "Harry Potter™ Hufflepuff™ Prisma Nail Polish": "Hufflepuff Prisma",
  "Harry Potter™ Slytherin™ Prisma Nail Polish": "Slytherin Prisma",
  "Harry Potter™  Cloak Of Invisibility - pH Reactive Nail Tint": "Cloak Of Invisibility",
  "Kwame x ORLY - Eggplant": "Eggplant",
};

// Gel items the generic gate reads as a topper, coats or a treatment.
const GEL = [
  "Golden Hour - Gel Nail Color", "GELFX Basecoat", "GELFX TOP2BOTTOM Gel Base & Topcoat", "GELFX No Cleanse Topcoat",
  "GELFX Liquid Etch Primer", "Matte Gel Topcoat -  0.3oz", "Gel Topcoat - 0.6oz", "Gel Topcoat - 0.3oz",
  "Easy-Off Gel Basecoat - 0.6 oz", "Easy-Off Gel Basecoat - 0.3 oz", "Bodyguard", "Nail Tip Primer",
];

describe("Orly store filter", () => {
  it("keeps exactly the polishes the generic gate misses", () => {
    const kept = ORLY.filter((product) => isOrlyPolish(product) === true).map((product) => product.title);
    assert.deepEqual([...kept].sort(), [...KIT_TAGGED, ...Object.keys(UNTYPED)].sort());
    assert.ok(ORLY.length > kept.length);
  });

  it("refuses gel, whatever the gate would file it under (D26)", () => {
    for (const title of GEL) {
      const product = ORLY.find((item) => item.title === title);
      assert.ok(product, title);
      assert.equal(isOrlyPolish(product), false, title);
      assert.equal(gateShopifyProduct(product, "OrlyShopify").accept, false, title);
      assert.equal(isOrlyPolish(product, { includeGel: true }), null, `${title} with includeGel`);
    }
  });

  it("keeps the regular polish of the same name, and care that is only tagged for gel users", () => {
    for (const title of ["Golden Hour", "Cuticle Oil+"]) {
      const product = ORLY.find((item) => item.title === title);
      assert.equal(gateShopifyProduct(product, "OrlyShopify").accept, true, title);
    }
  });

  it("ingests those polishes, with Orly's own topper tag deciding the category", () => {
    const titles = new Set([...KIT_TAGGED, ...Object.keys(UNTYPED)]);
    for (const product of ORLY.filter(({ title }) => titles.has(title))) {
      const category = product.title === "Touch of Magic" ? "topper" : "color";
      assert.deepEqual(gateShopifyProduct(product, "OrlyShopify"), { accept: true, category }, product.title);
    }
  });

  it("still rejects kits, sets, tools, gel, press-ons and packaging", () => {
    const rejected = [
      "1990s Lacquer 6PIX - Limited Edition", "Terra Nova 6PIX", "The Afterparty Eye Mask",
      "Harry Potter™ Magnetic Nail Polish Bundle", "Harry Potter™ Magnetic Nail Polish Trio & Magnetic Wand",
      "Harry Potter™ Magnetic Wand", "50th Anniversary Tote Bag", "Golden Ticket",
      "Premium Black Gift Packaging Tube", "Nail Prep and Cleanse Essentials",
    ];
    for (const title of rejected) {
      const product = ORLY.find((item) => item.title === title);
      assert.ok(product, title);
      assert.equal(gateShopifyProduct(product, "OrlyShopify").accept, false, title);
    }
    for (const type of ["Gel Color", "Press-On Nails", "Builder Gel"]) {
      const colors = ORLY.filter((item) => item.product_type === type && !/topper|coat/i.test(item.tags.join() + item.title));
      assert.ok(colors.length > 0, type);
      for (const product of colors) assert.equal(gateShopifyProduct(product, "OrlyShopify").accept, false, product.title);
    }
  });

  it("only forgives the tag for Orly", () => {
    const product = ORLY.find(({ title }) => title === "Red Rock");
    assert.equal(gateShopifyProduct(product, "ColorClubShopify").accept, false);
  });
});

describe("Orly title parser", () => {
  it("names the shade, not the product line", () => {
    for (const [title, name] of Object.entries(UNTYPED)) {
      assert.equal(parseOrlyTitle({ title }), name);
      assert.equal(shopifyStoreShadeName("OrlyShopify", { title }), name);
    }
  });

  it("names a mini after its polish, and keeps the size apart", () => {
    const minis = {
      "You're On Sapphire Breathable 11mL": ["You're On Sapphire", "11mL"],
      "Star Fire 11ml": ["Star Fire", "11ml"],
      "Are You Sherbert? Breathable 11mL": ["Are You Sherbert?", "11mL"],
      "BASKET CASE - Mini .18oz Bottle": ["BASKET CASE", ".18oz"],
    };
    for (const [title, [name, size]] of Object.entries(minis)) {
      assert.equal(parseOrlyTitle({ title }), name);
      assert.deepEqual(storeOtherSize("OrlyShopify", title), { name, size });
    }
    assert.equal(storeOtherSize("OrlyShopify", "You’re On Sapphire"), null);
    assert.equal(storeOtherSize("MooncatShopify", "Star Fire 11ml"), null);
  });

  it("leaves every other title as it is", () => {
    const changed = ORLY.filter((product) => !(product.title in UNTYPED) && isOrlyPolish(product) !== null)
      .filter((product) => parseOrlyTitle(product) !== null);
    assert.deepEqual(changed, []);
    for (const title of ["Lights On - ORLY FX Glow In The Dark Topper", "Harry Potter™ Colovaria No. 3 Topper", "Mini Buffer File Duo", "Polish Party"]) {
      assert.equal(parseOrlyTitle({ title }), null, title);
    }
  });
});
