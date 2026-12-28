/** Page parsers of the sitemap connector (lib/connectors/page-parsers), on trimmed copies of real pages. */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");

const { pageParserFor } = require("../dist/lib/connectors/page-parsers");
const { SitemapJsonLdConnector, buildCrawledRecord, gateCrawledPage } = require("../dist/lib/connectors/sitemap-jsonld");
const { readSourceSettings } = require("../dist/lib/source-settings");

const page = (name) => readFileSync(resolve(__dirname, "fixtures/pages", name), "utf8");
const parse = (source, url, html) => pageParserFor(source)(html, url);
const settings = (brand) => readSourceSettings({ brand, currency: "USD" });

/** The record of one parsed shade, as the connector builds it. */
function recordOf(brand, url, shade) {
  const gate = gateCrawledPage({ url, lastmod: null, product: shade.product, shade }, settings(brand), [url]);
  assert.equal(gate.accept, true, shade.name);
  return buildCrawledRecord(gate.gated, settings(brand)).record;
}

/** Runs a whole crawl over canned pages. */
async function crawl(source, brand, pages, prefixes) {
  const origin = new URL(prefixes[0]).origin;
  const sitemap = `<urlset>${Object.keys(pages).map((url) => `<url><loc>${url}</loc></url>`).join("")}</urlset>`;
  const bodies = { [`${origin}/robots.txt`]: "User-agent: *\nAllow: /", [`${origin}/sitemap.xml`]: sitemap, ...pages };
  let checkpoint = null;
  const connector = new SitemapJsonLdConnector(source, origin, settings(brand), {
    sitemapUrl: `${origin}/sitemap.xml`,
    productUrlPrefixes: prefixes,
    now: () => 0,
    sleep: async () => {},
    fetchImpl: async (url) => {
      const body = bodies[url];
      return { ok: body !== undefined && body !== 403, status: body === 403 ? 403 : body === undefined ? 404 : 200, headers: null, text: async () => String(body ?? "") };
    },
  });
  return connector.pullProducts({
    searchTerm: "", page: 1, pageSize: 100, maxRecords: 100, deadlineMs: 10_000_000,
    catalogCache: {
      durable: true, load: async () => null, save: async () => {},
      loadCheckpoint: async () => checkpoint, saveCheckpoint: async (value) => { checkpoint = { value, etag: "1" }; },
    },
  });
}

it("a source without a parser has none", () => {
  assert.equal(pageParserFor("OpiSitemap"), null);
  assert.equal(pageParserFor("toString"), null);
});

describe("Revlon", () => {
  const url = "https://www.revlon.com/en/us/products/revlon-super-lustrous-nail-enamel-7254060xxx/7254060xxx";
  const html = page("revlon.html");

  it("gives one shade per variant, with its number, barcode, price, picture and own address", () => {
    const shades = parse("RevlonSitemap", url, html);
    assert.deepEqual(shades.map((shade) => [shade.id, shade.name, shade.vendorCode, shade.productLine]), [
      ["7254060027", "Pure Pearl", "020", "Super Lustrous Nail Enamel"],
      ["7254060043", "Amethyst Smoke", "120", "Super Lustrous Nail Enamel"],
      ["7254060024", "Clear", "771", "Super Lustrous Nail Enamel"],
    ]);
    const record = recordOf("Revlon", url, shades[1]);
    assert.equal(record.externalId, "7254060043");
    assert.equal(record.gtin, "0309977467084");
    const { name, brand, price, currency, available, primaryImageUrl, productUrl } = record.normalized;
    assert.deepEqual({ name, brand, price, currency, available }, { name: "Amethyst Smoke", brand: "Revlon", price: "8.99", currency: "USD", available: true });
    assert.match(primaryImageUrl, /^https:\/\/images\.salsify\.com\//);
    assert.match(productUrl, /7254060xxx\?variant=/);
  });

  it("turns one page into several records in a crawl, and lists a shade of two pages once", async () => {
    const result = await crawl("RevlonSitemap", "Revlon", { [url]: html, [`${url}-copy`]: html }, [url]);
    assert.deepEqual(result.records.map((record) => record.normalized.name), ["Pure Pearl", "Amethyst Smoke", "Clear"]);
    assert.deepEqual(result.catalog, { externalIds: ["7254060027", "7254060043", "7254060024"], complete: true });
  });

  it("marks nothing missing when a page failed, because its shades are unknown", async () => {
    const result = await crawl("RevlonSitemap", "Revlon", { [url]: html, [`${url}-2`]: 403 }, [url]);
    assert.equal(result.records.length, 3);
    assert.equal(result.catalog.complete, false);
  });

  it("does not trust an address on another shop", () => {
    const [shade] = parse("RevlonSitemap", url, html);
    assert.equal(recordOf("Revlon", url, { ...shade, url: "https://elsewhere.example/x" }).normalized.productUrl, url);
  });

  it("gives nothing for a page without variants", () => {
    assert.deepEqual(parse("RevlonSitemap", url, "<html></html>"), []);
  });
});

describe("Sally Hansen", () => {
  const url = "https://www.sallyhansen.com/en-us/nail-color/miracle-gel";

  it("reads every shade of a line with its barcode, own color, finish and pictures", () => {
    const shades = parse("SallyHansenSitemap", url, page("sally-hansen.html"));
    assert.deepEqual(shades.map((shade) => [shade.id, shade.name, shade.hex, shade.descriptors]), [
      ["3616305706782", "Moonlight Mist", "#D1D0CE", ["Pearl"]],
      ["3616306164109", "Road Less Traveled", "#AD7671", ["Crème"]],
    ]);
    const { gtin, normalized } = recordOf("Sally Hansen", url, shades[1]);
    assert.equal(gtin, "3616306164109");
    assert.equal(normalized.productLine, "Miracle Gel");
    assert.equal(normalized.vendorHex, "#AD7671");
    assert.equal(normalized.productUrl, `${url}?shade=road-less-traveled`);
    assert.match(normalized.primaryImageUrl, /road-less-traveled.*-1\.jpg$/);
  });

  it("leaves out lamp-cured gel, press-on nails and kits", () => {
    for (const path of ["salon-gel-polish-gel-nail-color", "new-miracle-gel-short-ease-press-ons", "salon-gel-polish-starter-kit"]) {
      assert.deepEqual(parse("SallyHansenSitemap", `https://www.sallyhansen.com/en-us/nail-color/${path}`, page("sally-hansen.html")), []);
    }
  });
});

describe("Zoya", () => {
  const url = "https://zoya.artofbeauty.com/content/item/Zoya-Nail-Polish-Bevin-ZP587-Green-Mint-Cream-Sage.html";

  it("reads a nail color with its item number, price, picture and finish", () => {
    const [shade, ...rest] = parse("ZoyaSitemap", url, page("zoya.html"));
    assert.equal(rest.length, 0);
    const { externalId, normalized } = recordOf("Zoya", url, shade);
    assert.equal(externalId, "ZP587");
    assert.equal(normalized.name, "Bevin");
    assert.equal(normalized.vendorCode, "ZP587");
    assert.equal(normalized.price, "14.00");
    assert.equal(normalized.primaryImageUrl, "https://media.artofbeauty.com/Zoya_Nail_polish__Bevin_452.jpg");
    assert.deepEqual(shade.descriptors, ["Cream", "Green"]);
    assert.match(normalized.descriptionText, /sage green/);
  });

  it("leaves out petite bottles, sets and anything without a color family", () => {
    const html = page("zoya.html");
    for (const other of [
      html.replaceAll("ZP587", "ZP587R"),
      html.replace("itemName = `Bevin`", "itemName = `Bevin Petite`"),
      html.replace("itemName = `Bevin`", "itemName = `Sonnet Quad A`"),
      html.replace('id="ciFam"', 'id="other"'),
    ]) {
      assert.deepEqual(parse("ZoyaSitemap", url, other), []);
    }
  });
});

describe("Essie", () => {
  const url = "https://www.essie.com/nail-polish/enamel/pinks/eternal-optimist";

  it("reads the product, its barcode, and the line from the address", () => {
    const [shade] = parse("EssieSitemap", url, page("essie.html"));
    const { externalId, gtin, normalized } = recordOf("Essie", url, shade);
    assert.equal(externalId, "095008000343");
    assert.equal(gtin, "0095008000343");
    assert.equal(normalized.name, "Eternal Optimist");
    assert.equal(normalized.productLine, "Enamel");
    assert.doesNotMatch(normalized.primaryImageUrl, /[?&]h(?:ash)?=/, "the full-size picture");
  });

  it("gives nothing for a list page", () => {
    assert.deepEqual(parse("EssieSitemap", "https://www.essie.com/nail-polish/enamel/pinks", page("essie.html")), []);
  });
});

describe("Morgan Taylor", () => {
  const url = "https://gelish.com/colors/morgan-taylor";

  it("reads the lacquers and leaves out gel and other products", () => {
    const shades = parse("MorganTaylorSitemap", url, page("morgan-taylor.html"));
    assert.deepEqual(shades.map((shade) => [shade.id, shade.name]), [["3110969", "A-lister"], ["3110827", "Sea Foam"]]);
    const { normalized } = recordOf("Morgan Taylor", url, shades[1]);
    assert.equal(normalized.vendorCode, "3110827");
    assert.equal(normalized.price, "4.95");
    assert.equal(normalized.available, true);
    assert.match(normalized.productUrl, /^https:\/\/gelish\.com\/products\/morgan-taylor-sea-foam-.*\/3110827$/);
    assert.match(normalized.primaryImageUrl, /^https:\/\/cdn\.gelish\.com\/.*3110827.*-840px@2x\.webp$/, "a sized copy; the plain address is a 404");
  });
});

describe("Sinful Colors", () => {
  const url = "https://www.sinfulcolors.com/product/tokyo-pearl";

  it("reads the name out of its capitals, the barcode and the pictures", () => {
    const [shade] = parse("SinfulColorsSitemap", url, page("sinful-colors.html"));
    const { externalId, normalized } = recordOf("Sinful Colors", url, shade);
    assert.equal(externalId, "094600000126");
    assert.equal(normalized.name, "Tokyo Pearl");
    assert.equal(normalized.price, null);
    assert.equal(normalized.imageUrls.length, 2);
    assert.match(normalized.primaryImageUrl, /^https:\/\/www\.sinfulcolors\.com\/product\/media_/);
  });
});
