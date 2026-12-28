/**
 * Shops found readable in the December 2026 survey (docs/source-survey-2026-12.md): what each filter
 * and name parser makes of the shop's own products (trimmed fixtures), and that every row is
 * registered disabled and pending. A product maps to "name | stored category", or to null when dropped.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const { gateShopifyProduct, resolveBrandStoreVendor, SHOPIFY_SOURCES_PENDING_APPROVAL, SHOPIFY_SOURCE_BASE_URLS } = require("../dist/lib/connectors/shopify-generic");
const { shopifyStoreShadeName } = require("../dist/lib/connectors/shopify-title");
const { CONNECTOR_SOURCES_PENDING_APPROVAL, protocolOf } = require("../dist/lib/connectors/registry");
const { buildWooStoreRecord, gateWooStoreProduct } = require("../dist/lib/connectors/woocommerce-store");
const { classifyProductCategory } = require("../dist/lib/product-category");
const { readSourceSettings } = require("../dist/lib/source-settings");

const read = (path) => readFileSync(resolve(__dirname, path), "utf8");
const SEED = read("../../../docs/seed_data_sources.sql");

const SHOPS = {
  PiColorsShopify: {
    brand: "PI Colors",
    fixture: "pi-colors-products.json",
    migration: "20261228211000000_add-pi-colors-source.sql",
    products: {
      "Yeeted Love.000": "Yeeted Love.000 | color",
      "Wulfenite.400": "Wulfenite.400 | topper",
      "Fête.500": "Fête.500 | color",
      "Moonstone Blue": "Moonstone Blue | color",
      "Ionosphere.064 White Nail Polish": "Ionosphere.064 | color",
      "ToW.001 Taupe Nail Polish": "ToW.001 | color",
      "Diamond Blast.401 Silver Holographic Glitter Nail Polish Topper": "Diamond Blast.401 | topper",
      "It Was Agatha All Along Purple Nail Polish": "It Was Agatha All Along | color",
      "Cu(II).000 Green Nail Polish": "Cu(II).000 | color",
      "Tenrai": "Tenrai | color",
      "Cuticle Oil Unscented": "Cuticle Oil Unscented | treatment",
      "Peach Blossom Whipped Sugar Scrub": null,
      "Aurora Dust Artisan Soap Bar": null,
      "Mystery Polish - 1 Bottle": null,
      "Strawberry Puff Bubble Scoops": null,
      "Gift Card": null,
    },
  },
  LuridLacquerShopify: {
    brand: "Lurid Lacquer",
    fixture: "lurid-lacquer-products.json",
    migration: "20261228211100000_add-lurid-lacquer-source.sql",
    products: {
      "Congrats on 15 Years!": "Congrats on 15 Years! | color",
      "Coyote (PBE Exclusive--Limited Edition)": "Coyote | color",
      "Monarch Butterfly (PBE Exclusive-Limited Edition)": "Monarch Butterfly | color",
      "Adventure Awaits (magnetic)": "Adventure Awaits | color",
      "I Just Really F*cking Love Pink (limited edition)": "I Just Really F*cking Love Pink | color",
      "Edge Crush Test (2nd Anniversary)": "Edge Crush Test (2nd Anniversary) | color",
      "(Cauldron Kitty) Countdown to Spooky Season": "(Cauldron Kitty) Countdown to Spooky Season | color",
      "Margaret's Threadbare Hoodie": null,
      "Make of This Terrifying Gift": "Make of This Terrifying Gift | color",
      "Tibberz!!!": "Tibberz!!! | color",
      "Flickering Flames (shimmer mystery)": null,
      "HHC Mystery Overpour": null,
      "PPU Mystery Overpour": null,
      "Lurid Lacquer Digital Gift Card": null,
    },
  },
  JenAndBerriesShopify: {
    brand: "Jen & Berries",
    fixture: "jen-and-berries-products.json",
    migration: "20261228211200000_add-jen-and-berries-source.sql",
    products: {
      "reconciliation 2.0": "reconciliation 2.0 | color",
      "best of the rest": "best of the rest | topper",
      "side by side with a friend": "side by side with a friend | color",
      "snazberries": "snazberries | color",
      "cloud control": "cloud control | color",
      "head strong": "head strong | color",
      "darmok and jalad on the ocean": "darmok and jalad on the ocean | color",
      "overhaul": "overhaul | treatment",
      "flat track matte top coat": "flat track matte top coat | top_coat",
      "the precious cuticle & nail oil": "the precious cuticle & nail oil | treatment",
      "q's winter wonderland - full": null,
      "gilmore girls collection": null,
      "snazzymag vortex puck": null,
      "prototypes": null,
      "schitty polish box aug '26": null,
      "mystery overpour": null,
      "j&b bottle keychains": null,
      "jen & trekkies tank": null,
    },
  },
  JessicaWooCommerce: {
    brand: "Jessica",
    fixture: "jessica-products.json",
    migration: "20261228211300000_add-jessica-source.sql",
    products: {
      "Hollywood Custom Colour Nail Polish": "Hollywood | color",
      "Too Hot To Handle Phēnom Nail Polish": "Too Hot To Handle | color",
      "Decadent Phēnom nail polish": "Decadent | color",
      "Let&#8217;s Dew This Custom Colour Nail Polish": "Let’s Dew This | color",
      "Phēnom Base Coat": "Phēnom Base Coat | base_coat",
      "No Shine Matte Finish Top Coat": "No Shine Matte Finish Top Coat | top_coat",
      "Phenomen Cuticle Oil": "Phenomen Cuticle Oil | treatment",
      "Berry Christmas Custom Colour Nail Polish Gift Set": null,
      "Quick Dry Nail Polish Drops": null,
      "Speed Dry Spray Nail Polish Dryer": null,
      "Nail Polish Remover": null,
      "Enlighten Hand Brightening Crème": null,
      "Hand &amp; Body Bath": null,
      "Pink Cosmetic Bag": null,
    },
  },
  BcbLacquersShopify: {
    brand: "BCB Lacquers",
    fixture: "bcb-lacquers-products.json",
    migration: "20261228220100000_add-bcb-lacquers-source.sql",
    products: {
      "Hero Of Time": "Hero Of Time | color",
      "Blooming Orchid": "Blooming Orchid | color",
      "Mini Golf": "Mini Golf | color",
      "Midnight Snowglobe- *MAGNETIC*: December Swatcher Showcase": "Midnight Snowglobe | color",
      "Easy Freezy - Situationship *SINGLE* - December": "Easy Freezy | color",
      "Sex On A Throne - *REFLECTIVE GLITTER* - THROWBACK": "Sex On A Throne | color",
      "Temptation - *TOPPER* - GLOW IN THE DARK": "Temptation | topper",
      "Day 7 - *SOLAR*: Spirits Come Out To Play": "Spirits Come Out To Play | color",
      "Day 1- In The Company Of Monsters": "In The Company Of Monsters | color",
      "Smut of the Month - March: A Happy Ending": "A Happy Ending | color",
      "Ooooh! Shiny Rock - SHIMMAHS FB Group Custom": "Ooooh! Shiny Rock | color",
      "Reverse Cowgirl – *Topper*": "Reverse Cowgirl | topper",
      "Diamond Skin - Glossy Top Coat": "Diamond Skin - Glossy Top Coat | top_coat",
      "Base Runner - Base Coat": "Base Runner - Base Coat | base_coat",
      "Tinsel Topper Quad - *TOPPERS*": null,
      "Situationship Duo - April: Elphaba & Glinda (Wicked)": null,
      "Wanna See My Rock Collection?": null,
      "PPU Mystery Grab Bag": null,
      "4oz Whipped Sugar Scrub": null,
    },
  },
  ClionadhShopify: {
    brand: "Clionadh Cosmetics",
    fixture: "clionadh-products.json",
    migration: "20261228220200000_reopen-clionadh-source.sql",
    updatesRow: true,
    products: {
      "Ginto | Maggie's Mocktails": "Ginto | color",
      "Cemetery Nail Lacquer": "Cemetery | color",
      "H₂Olo Nail Lacquer": "H₂Olo | color",
      "Euphoric | Juicy Jelly Nail Lacquer": "Euphoric | topper",
      "Cloud 9 | Topper Nail Lacquer": "Cloud 9 | topper",
      "Don't Open Inside! Nail Lacquer": "Don't Open Inside! | color",
      "Palace Nail Lacquer": "Palace | color",
      "Palace | Pearlescent Multichrome Pigment": null,
      "Haunted Hollow Nail Lacquer Bundle": null,
      "Mystery Nail Lacquer Quad": null,
      "2025 Nail Lacquer Countdown Box Overpours": null,
      "Nail Lacquer Magnet Wand": null,
      "Clionadh Nail File": null,
    },
  },
  ArcanaLacquerShopify: {
    brand: "Arcana Lacquer",
    fixture: "arcana-lacquer-products.json",
    migration: "20261228220300000_add-arcana-lacquer-source.sql",
    products: {
      "Sparkling Skyscapes": "Sparkling Skyscapes | color",
      "Horn of Healing": "Horn of Healing | color",
      "Are you ready to commit a cardinal sin?": "Are you ready to commit a cardinal sin? | color",
      "Lucky Catch!": "Lucky Catch! | color",
      "Mass Wisteria (RL Discord Anniversary)": "Mass Wisteria (RL Discord Anniversary) | color",
      "Polished Elixir - Long Rest": "Polished Elixir - Long Rest Top Coat | top_coat",
      "Cuticle Oil - Long Rest": "Cuticle Oil - Long Rest | treatment",
      "Palettes of a Utopia (Full Collection)": null,
      "Mystery Collab Overpour": null,
      "Arcana Lacquer Gift Card": null,
    },
  },
  LumenShopify: {
    brand: "Lumen",
    fixture: "lumen-products.json",
    migration: "20261228220400000_add-lumen-source.sql",
    products: {
      "Last Kiss Of Light": "Last Kiss Of Light | color",
      "13th Floor": "13th Floor | color",
      "Fire": "Fire | color",
      "Fire Quick dry scented top coat": "Fire Quick dry scented top coat | top_coat",
      "Starwoven Viel Quick dry Scented Topcaot": "Starwoven Viel Quick dry Scented Topcoat | top_coat",
      "Prism Seal": "Prism Seal Top Coat | top_coat",
      "Illume Lift": "Illume Lift Base Coat | base_coat",
      "Lunar Canvas": "Lunar Canvas Base Coat | base_coat",
      "Tidal Bloom": "Tidal Bloom | top_coat",
      "Over pour Mystery": null,
      "The Complete Garden + Exclusive scented  topcoat+ free shipping": null,
      "LŪMEN latte collection bundle": null,
      "Fire Shimmer Powder": null,
      "Holographic LŪMEN collectors bottle sticker": null,
    },
  },
};

function rowOf(sql, source) {
  const start = sql.indexOf(`'${source}',`);
  assert.notEqual(start, -1, `${source} missing`);
  const row = sql.slice(start, sql.indexOf("::jsonb", start));
  return { row, metadata: JSON.parse(row.slice(row.indexOf("'{") + 1, row.lastIndexOf("}'") + 1).replaceAll("''", "'")) };
}

/** The shade name and the category materialization stores for it, or null when the gate drops the product. */
function readProduct(source, product, settings) {
  if (protocolOf(source) === "WooCommerce") {
    const gate = gateWooStoreProduct(product, source, settings);
    if (!gate.accept) return null;
    const { name, rawTitle, productType, tags } = buildWooStoreRecord(gate.gated, settings).normalized;
    return `${name} | ${classifyProductCategory({ shadeName: name, products: [{ title: rawTitle, productType, tags }] }).category}`;
  }
  if (!gateShopifyProduct(product, source, settings).accept) return null;
  const name = shopifyStoreShadeName(source, product) ?? product.title;
  const listing = { title: product.title, productType: product.product_type, tags: product.tags };
  return `${name} | ${classifyProductCategory({ shadeName: name, products: [listing] }).category}`;
}

for (const [source, shop] of Object.entries(SHOPS)) {
  describe(source, () => {
    const { row, metadata } = rowOf(SEED, source);
    const { products } = JSON.parse(read(`fixtures/${shop.fixture}`));

    it("keeps single polishes under their own name and drops the rest", () => {
      const settings = readSourceSettings(metadata, source);
      const actual = products.map((product) => [product.title ?? product.name, readProduct(source, product, settings)]);
      assert.deepEqual(Object.fromEntries(actual), shop.products);
    });

    it("files every kept product under one brand", () => {
      if (protocolOf(source) === "WooCommerce") return assert.equal(metadata.brand, shop.brand);
      for (const { vendor, title } of products) {
        if (shop.products[title] === null) continue;
        assert.equal(resolveBrandStoreVendor(vendor, metadata.vendorAliases, "wrong"), shop.brand, title);
      }
    });

    it("is registered disabled and pending, without a store OK, the same in the seed and the migration", () => {
      const woo = protocolOf(source) === "WooCommerce";
      assert.equal((woo ? CONNECTOR_SOURCES_PENDING_APPROVAL : SHOPIFY_SOURCES_PENDING_APPROVAL).has(source), true);
      if (!woo) assert.ok(row.includes(`'${SHOPIFY_SOURCE_BASE_URLS[source]}'`));
      assert.match(row, /,\s*false,\s*'\{/);
      assert.equal(metadata.pendingApproval, true);
      for (const key of ["permission", "imagesPermitted", "blocked"]) assert.equal(key in metadata, false, key);
      const [up, down] = read(`../migrations/${shop.migration}`).split("-- Down Migration");
      const id = shop.migration.split("_")[0];
      assert.doesNotMatch(up, /enabled\s*=\s*true|DO UPDATE/);
      if (shop.updatesRow) {
        const note = /\|\| '( Update (?:[^']|'')*)'/.exec(up)[1].replaceAll("''", "'");
        assert.ok(metadata.notes.endsWith(note));
        assert.match(up, /AND NOT enabled;/);
      } else {
        const { insertedByMigration, ...inserted } = rowOf(up, source).metadata;
        assert.equal(insertedByMigration, id);
        assert.deepEqual(inserted, metadata);
        assert.match(up, /ON CONFLICT \(name\) DO NOTHING/);
      }
      assert.ok(down.includes(`'${id}'`), "the Down touches only this migration's row");
    });
  });
}
