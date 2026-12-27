const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

// Count AI color-name lookups: replace the module in the require cache before the connector loads.
const detectionPath = require.resolve("../dist/lib/connectors/color-name-detection");
const realDetection = require(detectionPath);
let lookups = 0;
let lookedUp = [];
let answer = { hex: "#112233", provider: "azure-openai" };
require.cache[detectionPath].exports = {
  ...realDetection,
  detectHexFromColorName: async (colorName) => {
    lookups += 1;
    lookedUp.push(colorName);
    return answer;
  },
};

const { ShopifyGenericConnector, gateShopifyProduct } = require("../dist/lib/connectors/shopify-generic");

function makeCatalog(size) {
  const products = [];
  for (let i = 0; i < size; i += 1) {
    const accessory = i % 10 === 0;
    products.push({
      id: 1000 + i,
      title: accessory ? `Rhinestone Charm ${i}` : `Shade ${i}`,
      handle: `shade-${i}`,
      vendor: "Test Brand",
      product_type: accessory ? "Nail Art" : "Nail Polish",
      tags: "nail-polish, color:red",
      published_at: new Date(Date.UTC(2026, 0, 1) + i * 3600_000).toISOString(),
      variants: [{ id: i, title: "Default Title" }],
      images: [],
    });
  }
  return products;
}

function pull(connector, products, page) {
  return connector.pullProducts({
    searchTerm: "",
    page,
    pageSize: 250,
    maxRecords: 250,
    catalogCache: { load: async () => products, save: async () => {} },
  });
}

describe("ShopifyGenericConnector — gate first, enrich only the page window", () => {
  it("runs the AI color-name lookup once per returned record, not once per catalog product", async () => {
    const connector = new ShopifyGenericConnector("TestBrandShopify", "https://example.test", { currency: "USD" });
    const products = makeCatalog(600);

    lookups = 0;
    const first = await pull(connector, products, 2);
    assert.ok(first.records.length > 0 && first.records.length <= 250);
    assert.equal(lookups, first.records.length);
    assert.equal(first.metadata.fetchedProductCount, 600);
    assert.equal(first.metadata.sourceCount, 540);

    lookups = 0;
    const second = await pull(connector, products, 2);
    assert.equal(lookups, second.records.length);
    assert.deepEqual(
      second.records.map((r) => r.externalId),
      first.records.map((r) => r.externalId)
    );
  });

  it("stores an Orly mini under its polish's name, with the size beside it", async () => {
    const titled = async (title) => {
      const connector = new ShopifyGenericConnector("OrlyShopify", "https://example.test", { currency: "USD" });
      return (await pull(connector, [{ ...makeCatalog(2)[1], title }], 1)).records[0].normalized;
    };
    const mini = await titled("Star Fire 11ml");
    assert.deepEqual([mini.name, mini.rawTitle, mini.otherSize], ["Star Fire", "Star Fire 11ml", "11ml"]);
    assert.equal("otherSize" in (await titled("Star Fire")), false);
  });

  it("keeps Holo Taco's first finish as its own connector read it, so its shades keep their identity", async () => {
    const product = { ...makeCatalog(2)[1], tags: ["collection:Retirement", "finish:creme", "type:nail-polish"] };
    const finishesOf = async (source) => {
      const connector = new ShopifyGenericConnector(source, "https://example.test", { currency: "USD" });
      return (await pull(connector, [product], 1)).records[0].normalized.finishes;
    };
    assert.deepEqual(await finishesOf("HoloTacoShopify"), ["creme"]);
    assert.deepEqual(await finishesOf("MooncatShopify"), ["Retirement", "creme", "nail-polish"]);
  });

  it("gateShopifyProduct rejects accessories and accepts polish with its category", () => {
    const [accessory, polish] = [makeCatalog(1)[0], makeCatalog(2)[1]];
    assert.equal(gateShopifyProduct(accessory, "TestBrandShopify").accept, false);
    const gate = gateShopifyProduct(polish, "TestBrandShopify");
    assert.equal(gate.accept, true);
    assert.equal(gate.category, "color");
  });

  it("matches the search term against the resolved brand as well as the raw vendor", async () => {
    const connector = new ShopifyGenericConnector("NightOwlLacquerShopify", "https://example.test", { currency: "USD" });
    const products = makeCatalog(3).map((product) => ({ ...product, vendor: "vendor-unknown" }));

    const result = await connector.pullProducts({
      searchTerm: "night owl",
      page: 1,
      pageSize: 250,
      maxRecords: 250,
      catalogCache: { load: async () => products, save: async () => {} },
    });

    // Product 0 is an accessory (gated out); the two polishes match through the brand.
    assert.equal(result.records.length, 2);
  });

  it("matches the search term against derived collection and finish values, as the record carries them", async () => {
    const connector = new ShopifyGenericConnector("TestBrandShopify", "https://example.test", { currency: "USD" });
    const products = makeCatalog(3).map((product, i) => ({
      ...product,
      tags: i === 1 ? "nail-polish, collection:  Fall   Drop , finish: Linear Holo" : "nail-polish",
    }));
    const search = (searchTerm) =>
      connector.pullProducts({
        searchTerm,
        page: 1,
        pageSize: 250,
        maxRecords: 250,
        catalogCache: { load: async () => products, save: async () => {} },
      });

    for (const term of ["fall   drop", "linear holo"]) {
      const result = await search(term);
      assert.deepEqual(result.records.map((r) => r.externalId), ["1001"], term);
    }
  });
});

describe("ShopifyGenericConnector — reuse of stored name colors (#532)", () => {
  const products = makeCatalog(4).slice(1);
  const connector = () => new ShopifyGenericConnector("TestBrandShopify", "https://example.test", { currency: "USD" });

  /** Pulls the three polishes; `stored` maps an external id to what the earlier run saved. */
  async function pullWith(stored) {
    lookups = 0;
    const asked = [];
    const { records } = await connector().pullProducts({
      searchTerm: "",
      page: 1,
      pageSize: 250,
      maxRecords: 250,
      catalogCache: { load: async () => products, save: async () => {} },
      ...(stored && {
        loadStoredNameColors: async (ids) => {
          asked.push(ids);
          return new Map(Object.entries(stored));
        },
      }),
    });
    return { asked, byId: Object.fromEntries(records.map((r) => [r.externalId, r.normalized])) };
  }

  afterEach(() => {
    answer = { hex: "#112233", provider: "azure-openai" };
  });

  it("asks only for products whose brand and color name are not answered yet", async () => {
    const { byId: first } = await pullWith(null);
    assert.equal(lookups, 3);
    const keep = (id) => ({
      brand: first[id].brand,
      colorName: first[id].colorName,
      nameHex: "#ABCDEF",
      nameHexSource: "ai-lookup",
    });

    const { asked, byId } = await pullWith({ 1001: keep(1001), 1002: { ...keep(1002), colorName: "Old Name" } });
    assert.deepEqual(asked.map((ids) => [...ids].sort()), [["1001", "1002", "1003"]], "one read per page");
    assert.equal(lookups, 2, "the renamed and the new product");
    assert.equal(byId[1001].nameHex, "#ABCDEF");
    assert.equal(byId[1001].nameHexSource, "ai-lookup");
    assert.equal(byId[1001].hexSource, "ai-lookup");
    assert.equal(byId[1002].nameHex, "#112233");

    await pullWith({ 1001: { ...keep(1001), brand: "Another Brand" } });
    assert.equal(lookups, 3, "a product moved to another brand is asked again");
    await pullWith({ 1001: { ...keep(1001), colorName: "Default Title" } });
    assert.equal(lookups, 3, "an answer to Shopify's placeholder name (#906) is asked again");
  });

  it("asks about the shade's name, never a variant option (#906)", async () => {
    const [polish] = products;
    lookedUp = [];
    for (const variants of [
      [{ id: 1, title: "Default Title", option1: "Default Title" }],
      [{ id: 1, option1: "Full Size" }, { id: 2, option1: "Mini", option2: "Unscented" }],
      [],
    ]) {
      const { records } = await pull(connector(), [{ ...polish, title: "Wildberry", variants }], 1);
      assert.equal(records[0].normalized.colorName, "Wildberry");
    }
    assert.deepEqual(lookedUp, ["Wildberry", "Wildberry", "Wildberry"]);
  });

  it("does not ask again when the AI knew no color, and keeps the guess made then", async () => {
    answer = { hex: "#FF0000", provider: "builtin", aiFoundNone: true };
    const { byId: first } = await pullWith(null);
    assert.deepEqual([first[1001].nameHexSource, first[1001].nameHexAiFoundNone], ["builtin-lookup", true]);
    const stored = (id, nameHex, nameHexSource) => ({ brand: first[id].brand, colorName: first[id].colorName, nameHex, nameHexSource });
    const { byId } = await pullWith({
      1001: stored(1001, "#FF0000", "builtin-lookup"),
      1002: stored(1002, null, null),
      1003: { ...stored(1003, null, null), colorName: "Old Name" },
    });
    assert.equal(lookups, 1, "only the renamed product");
    assert.deepEqual([byId[1001].nameHex, byId[1001].nameHexSource, byId[1001].nameHexAiFoundNone], ["#FF0000", "builtin-lookup", true]);
    assert.deepEqual([byId[1002].nameHex, byId[1002].nameHexSource, byId[1002].nameHexAiFoundNone], [null, null, true]);
  });

  it("records a builtin guess as one, so a later run asks the AI again", async () => {
    answer = { hex: "#FF0000", provider: "builtin" };
    const { byId } = await pullWith(null);
    assert.equal(byId[1001].nameHexSource, "builtin-lookup");
    answer = { hex: null, provider: "none" };
    assert.equal((await pullWith(null)).byId[1001].nameHexSource, null);
  });
});

describe("ShopifyGenericConnector — page limit (SHOPIFY_CONNECTOR_MAX_PAGES / settings.maxPages)", () => {
  const { readSourceSettings } = require("../dist/lib/source-settings");
  let originalFetch;
  let pagesRequested;
  let originalDelay;
  beforeEach(() => {
    originalDelay = process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS;
    process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS = "0";
    originalFetch = globalThis.fetch;
    pagesRequested = [];
    // A store with 35 full pages of 250 products and a short 36th page.
    globalThis.fetch = async (url) => {
      const page = Number(new URL(url).searchParams.get("page"));
      pagesRequested.push(page);
      const count = page <= 35 ? 250 : 10;
      const products = Array.from({ length: count }, (_, i) => ({
        id: page * 1000 + i,
        title: `Shade ${page}-${i}`,
        vendor: "Test Brand",
        product_type: "Nail Polish",
        tags: "nail-polish",
        variants: [],
        images: [],
      }));
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        headers: { get: () => null },
        text: async () => JSON.stringify({ products }),
      };
    };
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalDelay === undefined) delete process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS;
    else process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS = originalDelay;
  });

  const pullAll = (settings) =>
    new ShopifyGenericConnector("TestBrandShopify", "https://example.test", { currency: "USD", settings }).pullProducts({
      searchTerm: "",
      page: 1,
      pageSize: 250,
      maxRecords: 250,
    });

  it("stops at the default 30 pages without a per-source limit", async () => {
    const result = await pullAll(undefined);
    assert.equal(pagesRequested.length, 30);
    assert.equal(result.metadata.fetchedProductCount, 30 * 250);
    assert.equal(result.catalog.complete, false, "a truncated read is not a complete catalog");
  });

  it("reads a 35-page store to the end with settings.maxPages 40", async () => {
    const result = await pullAll(readSourceSettings({ kind: "retailer", maxPages: 40 }));
    assert.equal(pagesRequested.length, 36);
    assert.equal(result.metadata.fetchedProductCount, 35 * 250 + 10);
    assert.equal(result.catalog.complete, true);
  });

  it("waits SHOPIFY_CONNECTOR_PAGE_DELAY_MS between consecutive pages, not after the last", async () => {
    process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS = "40";
    const stamps = [];
    const inner = globalThis.fetch;
    globalThis.fetch = async (url) => {
      stamps.push(Date.now());
      return inner(url);
    };
    await pullAll(readSourceSettings({ kind: "retailer", maxPages: 3 }));
    assert.equal(stamps.length, 3);
    for (let i = 1; i < stamps.length; i += 1) {
      assert.ok(stamps[i] - stamps[i - 1] >= 38, `gap ${stamps[i] - stamps[i - 1]}ms`);
    }
  });
});
