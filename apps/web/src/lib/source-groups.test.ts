import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { AdminSourceListItem } from "swatchwatch-shared";
import { groupByBrand, pickableSources, sourceGroup, sourceLabel, sourceTypeLabel, splitSources } from "./source-groups";

function source(name: string, o: Partial<AdminSourceListItem> = {}): AdminSourceListItem {
  return {
    dataSourceId: 1, name, displayName: name, brandName: null, baseUrl: null, kind: "brand", connector: "Shopify",
    fetchable: true, needsStoreOk: true, enabled: true, permission: { status: "granted" }, permissionStored: true,
    onWithoutOk: false, imagesPermitted: true, currency: null, termsScrapingClause: null, termsCheckedAt: null,
    lastJob: null, liveListings: 0, shades: 0, ...o,
  };
}
const orly = source("OrlyShopify", { brandName: "Orly" });
const beyond = source("BeyondPolishShopify", { displayName: "Beyond Polish", kind: "retailer" });
// Open data and lookups have no stored kind, so the API calls them "brand"; they are no brand's store.
const makeup = source("MakeupAPI", { displayName: "Makeup API", connector: "MakeupAPI", needsStoreOk: false });
const capture = source("UserCapture", { displayName: "User Capture", connector: "Custom", fetchable: false, needsStoreOk: false });

describe("sourceGroup", () => {
  it("tells a brand's own store from retailers, feeds and reference sources", () => {
    assert.deepEqual(
      [orly, beyond, source("AcmeFeed", { kind: "feed" }), makeup, capture].map(sourceGroup),
      ["brand", "retailer", "feed", "reference", "reference"]
    );
  });
});

describe("sourceLabel and sourceTypeLabel", () => {
  it("shows the brand's own name, else the source's", () => {
    assert.equal(sourceLabel(source("CndShopify", { displayName: "Cnd", brandName: "CND" })), "CND");
    assert.equal(sourceLabel(beyond), "Beyond Polish");
  });

  it("names the shop system in plain words; Holo Taco is a Shopify store like the rest", () => {
    const types = (["HoloTaco", "Shopify", "WooCommerce", "BigCartel", "ProductFeed", "SitemapJsonLd", "MakeupAPI"] as const)
      .map((connector) => sourceTypeLabel(source("x", { connector })));
    assert.deepEqual(types, ["Shopify", "Shopify", "WooCommerce", "Big Cartel", "Product feed", "Sitemap", "Open data"]);
    assert.equal(sourceTypeLabel(capture), "—");
  });
});

describe("groupByBrand", () => {
  it("lists a brand's stores under one name, in the order given, and the rest apart", () => {
    const shopify = source("PotionPolishShopify", { brandName: "Potion Polish" });
    const bigCartel = source("PotionPolishBigCartel", { brandName: "Potion Polish", connector: "BigCartel" });
    const { brandStores, others } = groupByBrand([bigCartel, beyond, orly, shopify, makeup]);
    assert.deepEqual(brandStores.map((b) => [b.brand, b.sources.map((s) => s.name)]), [
      ["Potion Polish", ["PotionPolishBigCartel", "PotionPolishShopify"]],
      ["Orly", ["OrlyShopify"]],
    ]);
    assert.deepEqual(others.map((s) => s.name), ["BeyondPolishShopify", "MakeupAPI"]);
  });
});

describe("pickableSources", () => {
  const available = [{ name: "OrlyShopify" }, { name: "BeyondPolishShopify" }, { name: "AcmeShopify" }];

  it("names and splits the sources a job can run on", () => {
    const { brandStores, others } = splitSources(pickableSources(available, [orly, beyond]));
    assert.deepEqual(brandStores.map((s) => [s.name, s.label, s.type]), [["OrlyShopify", "Orly", "Shopify"]]);
    // Not in the admin list yet: still offered, by its stored name.
    assert.deepEqual(others.map((s) => s.label), ["AcmeShopify", "Beyond Polish"]);
  });

  it("offers every source by its stored name when the admin list could not be loaded", () => {
    const { brandStores, others } = splitSources(pickableSources(available, null));
    assert.equal(brandStores.length, 0);
    assert.equal(others.length, 3);
  });
});
