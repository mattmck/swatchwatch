const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");
const { shopifyStoreShadeName } = require("../dist/lib/connectors/shopify-title");
const { parseFinishesFromText } = require("../dist/lib/finish-text");
const { classifyProductCategory } = require("../dist/lib/product-category");
const { shopifyProductText } = require("../dist/lib/product-text");

const SOURCE = "GlamPolishShopify";
const NOTE =
  "Please Note: These nail polishes contains flakes or glitter and will dry with a slightly textured finish they require 1-2 coats of Glossy top coat for a smooth finish. Batches may vary, some pigments and glitters may settle to the bottom of the bottle.";

/** A product as glampolish.com.au listed it on 2026-12-27 (type and tags say nothing about polish). */
function product(title, { price = "14.00", body = `<p><strong>Full Size Nail&nbsp;Polish</strong></p><p>${NOTE}</p>` } = {}) {
  return {
    id: 1,
    title,
    vendor: "GlamPolish",
    product_type: "",
    tags: ["Narnia"],
    body_html: body,
    variants: [
      { title: "Shipping to USA or International", price },
      { title: "Shipping to Australia", price },
    ],
  };
}
const accepted = (item) => gateShopifyProduct(item, SOURCE).accept;
const name = (title) => shopifyStoreShadeName(SOURCE, product(title)) ?? title;

describe("Glam Polish store filter", () => {
  it("keeps single bottles, whatever word is in the name", () => {
    for (const title of ["Me Before You", "Deep Magic - Limited Edition", "A Fine Addition To My Collection - Limited Edition"]) {
      assert.equal(accepted(product(title)), true, title);
    }
    assert.equal(gateShopifyProduct(product("Me Before You"), "PlainShopify").accept, false, "the generic filter alone drops it");
  });

  it("keeps a single bottle of a trio, and drops the trio", () => {
    assert.equal(accepted(product("Fang-tastic! - 2025 Limited Edition Halloween Trio")), true);
    assert.equal(accepted(product("2024 Limited Edition Halloween Trio Set", { price: "42.00" })), false);
  });

  it("drops sets, by their count or their price", () => {
    const six = `<p>6 x Full Size Nail Polish</p><p>${NOTE}</p>`;
    assert.equal(accepted(product("Spell Book", { price: "20.00", body: six })), false);
    assert.equal(accepted(product("Paint It Pink", { price: "270.00" })), false);
  });

  it("drops bottles whose shade is a surprise and the shipping listing", () => {
    for (const title of [
      "In Bloom - Mystery DOORBUSTER (Small Batch Limited Edition)",
      "Halloween Horror Shop 2026 SPECIAL EDITION - Individual Shades - SHIPPING TO AUSTRALIA ONLY",
      "BLACK FRIDAY DOORBUSTER AUSTRALIA ONLY (Small Batch Limited Edition) LIMIT 1 BOTTLE PER CUSTOMER (Copy)",
    ]) {
      assert.equal(accepted(product(title)), false, title);
    }
  });

  it("drops brushes and gift cards", () => {
    assert.equal(accepted(product("Skinny Brush  - 6 Pieces", { price: "2.20", body: "Pack includes six replacement brushes" })), false);
    assert.equal(accepted(product("Gift Cards", { price: "25.00", body: "Shopping for someone else?" })), false);
  });
});

describe("Glam Polish shade names", () => {
  it("lose the release notes after them", () => {
    for (const [title, expected] of [
      ["Black Velvet - Black Hearted Beauties Group Custom", "Black Velvet"],
      ["Throne Of Glass - Shades Of Cyan - July Group Exclusive", "Throne Of Glass"],
      ["Hidey-Ho! - - Halloween Horror Shop SPECIAL EDITION", "Hidey-Ho!"],
      ["Rhiannon- Limited Edition", "Rhiannon"],
      ["Night Circus DOORBUSTER (Overpour Limited Edition)", "Night Circus"],
      ["Purple Reign - DOORBUSTER (Small Batch Limited Edition) LIMIT 1 BOTTLE PER CUSTOMER", "Purple Reign"],
      ["Chasing Rainbows - Limited Edition (23 Karat Gold Leaf & Iridescent Flakies)", "Chasing Rainbows"],
      ["\u00a0I Bask In The Glow Of Weird - Limited Edition", "I Bask In The Glow Of Weird"],
      ["Royal Bling (Topper) - Limited Edition", "Royal Bling (Topper)"],
    ]) {
      assert.equal(name(title), expected);
    }
  });

  it("keep everything that is part of the name", () => {
    for (const title of ["Me Before You", "Clock Is Ticking, Twilight", "Salt - Pepper", "Ki Ki Ki, Ma Ma Ma"]) {
      assert.equal(name(title), title);
    }
  });
});

describe("the category stored with the shade", () => {
  const stored = (title) => classifyProductCategory({ shadeName: name(title), products: [{ title, tags: ["Narnia"] }] }).category;
  it("is color for one bottle of a trio and a name that ends in My Collection", () => {
    assert.equal(stored("Fang-tastic! - 2025 Limited Edition Halloween Trio"), "color");
    assert.equal(stored("A Fine Addition To My Collection - Limited Edition"), "color");
  });
  it("still reads the trio and the collection as sets", () => {
    for (const title of ["Never Trust The Living - 2022 Limited Edition Halloween Trio Set", "Delia Deetz - Limited Edition Trio", "Buffyverse Collection"]) {
      assert.equal(stored(title), "accessory", title);
    }
  });
});

describe("a store's general care note", () => {
  it("gives no finish, and the words about this polish still do", () => {
    assert.deepEqual(parseFinishesFromText(shopifyProductText(product("Me Before You")).descriptionText), []);
    const described = product("Little Osha", { body: `<p>Full Size Nail Polish</p><p>A bright purple base with shimmer</p><p>${NOTE}</p>` });
    assert.deepEqual(parseFinishesFromText(shopifyProductText(described).descriptionText), ["shimmer"]);
    assert.deepEqual(parseFinishesFromText("This holographic polish is full of flakes which may settle over time."), ["holographic", "flake"]);
  });
});
