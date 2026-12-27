const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { gateShopifyProduct, enrichShopifyRecord } = require("../dist/lib/connectors/shopify-generic");
const { shopifyStoreShadeName } = require("../dist/lib/connectors/shopify-title");

const SHADE = "<p>A deep sapphire blue magnetic polish with a golden-green flash.</p>";

function product(title, extra = {}) {
  return { id: 1, title, vendor: "Store", product_type: "", tags: [], body_html: SHADE, variants: [{ title: "Default Title", price: "13.00" }], ...extra };
}
const gate = (source, item) => gateShopifyProduct(item, source);
const priced = (price) => ({ variants: [{ title: "Default Title", price }] });

const SHOPS = [
  "LoudBabbsShopify", "LightsLacquerShopify", "RedEyedLacquerShopify", "MoonShineManiShopify",
  "DrunkFairyPolishShopify", "PrismParadeShopify", "GardenPathLacquersShopify", "NightOwlLacquerShopify",
];

describe("stores that leave the product type empty", () => {
  it("keep a described single bottle that the generic gate drops", () => {
    const item = product("Love at First Light");
    assert.equal(gate("PlainShopify", item).accept, false);
    for (const source of SHOPS) assert.deepEqual(gate(source, item), { accept: true, category: "color" }, source);
  });

  it("drop sets, merch, tools and care, even when the text talks about polish", () => {
    for (const title of [
      "Holodaze Bundle", "Secret Santa Set", "Office Party Quad", "Mystery Shade", "Gift Card", "Loud Bottle Sticker",
      "Goliath + October's Art Print", "Red Ink Nail Tattoos", "Paddle Brush 43mm", "Linen Spray", "Awesome Sauce | Smudge Fixer",
      "Soothe Criminal Acetone Additive", "LOUD-not-perfect",
      "PG13 Coloring Book", "Glitter Tamer", "LE Overpours", "Collab Da Balm-er Overpour",
    ]) {
      for (const source of SHOPS) assert.equal(gate(source, product(title)).accept, false, `${source}: ${title}`);
    }
  });

  it("go by the price of one bottle", () => {
    assert.equal(gate("LoudBabbsShopify", product("Dead Lit", priced("72.00"))).accept, false);
    assert.equal(gate("LoudBabbsShopify", product("Cozy Winky Babbs", priced("3.00"))).accept, false);
  });

  it("keep a shade with no description only at the store's own bottle price", () => {
    const silent = { body_html: "" };
    assert.equal(gate("RedEyedLacquerShopify", product("Emerald Boa", silent)).accept, true);
    assert.equal(gate("RedEyedLacquerShopify", product("Emerald Boa", { ...silent, ...priced("11.00") })).accept, false);
    assert.equal(gate("PrismParadeShopify", product("Y2K", silent)).accept, false, "no such price is set for this store");
  });

  it("do not let the price alone speak for merch", () => {
    const silent = { body_html: "" };
    for (const title of ["Nail Charms", "Dotting Pen", "Swatch Sticks", "Lip Gloss", "Dead Lit Bookmark"]) {
      assert.equal(gate("RedEyedLacquerShopify", product(title, silent)).accept, false, title);
    }
    assert.equal(gate("PrismParadeShopify", product("Candle Flickers Out")).accept, true, "a described shade may be called that");
  });

  it("drop care products that carry a coat's tag", () => {
    const tags = ["bundles", "Let's Go! Quick Dry Top Coat"];
    for (const title of ["Rehydrating Hand Cream 4oz", "Moisturizing Sugar Scrub", "4oz Refill Let's Go! Quick Dry Top Coat"]) {
      assert.equal(gate("MoonShineManiShopify", product(title, { tags })).accept, false, title);
    }
    assert.equal(gate("MoonShineManiShopify", product("Let's Go! Quick Dry Top Coat", { tags })).category, "top_coat");
  });

  it("leave typed products to the generic gate", () => {
    assert.equal(gate("LightsLacquerShopify", product("Cherie", { product_type: "Apparel" })).accept, false);
    assert.equal(gate("LightsLacquerShopify", product("Cherie", { product_type: "Nail Polish", ...priced("72.00") })).accept, true);
  });

  it("ignore Moon Shine Mani's bundles tag, there and nowhere else, and do not store it", async () => {
    const tagged = product("Azriel", { tags: ["bundles", "holo"] });
    assert.equal(gate("MoonShineManiShopify", tagged).accept, true);
    assert.equal(gate("PrismParadeShopify", tagged).accept, false);
    const record = await enrichShopifyRecord(tagged, {
      baseUrl: "https://example.com", brandName: "Moon Shine Mani", source: "MoonShineManiShopify", category: "color",
      storeCurrency: { currency: "USD", source: "source_metadata" }, storedNameColor: { brand: "Store", colorName: "Azriel", nameHex: null, nameHexSource: null },
    });
    assert.deepEqual(record.normalized.tags, ["holo"]);
  });
});

describe("their shade names", () => {
  const name = (source, title) => shopifyStoreShadeName(source, product(title)) ?? title;
  it("lose the note around them", () => {
    for (const [source, title, expected] of [
      ["DrunkFairyPolishShopify", "Rainbow Fish | Flaky Jelly Nail Polish", "Rainbow Fish"],
      ["DrunkFairyPolishShopify", "Fireheart | LIMITED EDITION | Flaky Crelly Nail Polish", "Fireheart"],
      ["DrunkFairyPolishShopify", "Slice of Heaven | Rainbow Slice Topper", "Slice of Heaven"],
      ["MoonShineManiShopify", "Walking After Midnight 2.0 - LE Comeback", "Walking After Midnight 2.0"],
      ["NightOwlLacquerShopify", "Candy Cane (LE Crelly)", "Candy Cane"],
      ["NightOwlLacquerShopify", "Glimmer (Small Batch LE)", "Glimmer"],
      ["PrismParadeShopify", "Ghosted - Glow-In-The-Dark Topper", "Ghosted"],
      ["GardenPathLacquersShopify", "Small Batch: Keep the Devil at Bay", "Keep the Devil at Bay"],
      ["GardenPathLacquersShopify", "Enchanted Pages: GPL x simplymadetobe", "Enchanted Pages"],
    ]) {
      assert.equal(name(source, title), expected);
    }
  });
  it("tell a remade polish from the first one by the handle", () => {
    const remade = product("Crimson Claus | Red Jelly Nail Polish with an Aurora Shimmer", { handle: "crimson-claus-v2-holo-daze" });
    assert.equal(shopifyStoreShadeName("DrunkFairyPolishShopify", remade), "Crimson Claus v2");
    assert.equal(shopifyStoreShadeName("DrunkFairyPolishShopify", { ...remade, handle: "crimson-claus" }), "Crimson Claus");
  });
  it("keep the rest", () => {
    for (const [source, title] of [
      ["DrunkFairyPolishShopify", "Glasswing Glaze | Top Coat"],
      ["DrunkFairyPolishShopify", "Veiled Threat | Base Coat/Topper/Polish"],
      ["MoonShineManiShopify", "Welcome to the Party, Pal"],
      ["NightOwlLacquerShopify", "Moon (Fullest)"],
      ["PrismParadeShopify", "La Sirène"],
      ["GardenPathLacquersShopify", "Copy, Moon Joy"],
    ]) {
      assert.equal(name(source, title), title);
    }
  });
});
