const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { exportListings, newListings, rawExternalId, toSavedProduct } = require("../dist/lib/listing-transfer");
const { applyHexCopy, parseHexCopyItems } = require("../dist/lib/hex-copy");
const { parseNormalizedRequest, buildBulkRunRequest } = require("../dist/lib/ingestion-job-request");
const { createIngestionCatalogCache } = require("../dist/lib/ingestion-catalog-cache");

const color = (listings, hex, extra = {}) => ({
  listings, hex, confidence: 0.9, model: "gpt-5.4-mini-color", promptVersion: "p1", readAt: "2026-12-30T02:00:00.000Z", ...extra,
});

describe("listing transfer", () => {
  it("hands each connector its saved list in the shape it caches", () => {
    const shopify = { id: 42, title: "Jinx" };
    const bigCartel = { permalink: "jinx", id: 7, name: "Jinx" };
    assert.equal(toSavedProduct("BeyondPolishShopify", shopify), shopify);
    assert.equal(rawExternalId("BeyondPolishShopify", shopify), "42");
    assert.deepEqual(toSavedProduct("ColoresDeCarolBigCartel", bigCartel).product, bigCartel);
    assert.equal(rawExternalId("ColoresDeCarolBigCartel", bigCartel), "jinx");
    assert.equal(toSavedProduct("OpiSitemap", shopify), null, "a crawler does not read a saved list");
  });

  it("imports only listings this environment does not have, once each", async () => {
    let params;
    const query = async (_sql, values) => ((params = values), { rows: [{ id: "1" }] });
    const result = await newListings(query, 9, "BeyondPolishShopify", [{ id: 1 }, { id: 2 }, { id: 2 }, { title: "no id" }]);
    assert.deepEqual(params, [9, ["1", "2"]]);
    assert.deepEqual([result.externalIds, result.known, result.invalid], [["2"], 1, 1]);
  });

  it("pages the export and never offers a user's own shade", async () => {
    let sql;
    const row = { externalProductId: "5", source: "S", externalId: "1", shadeId: "3", brand: "B", name: "N", shadeKey: "b|n", storageUrl: null, raw: {} };
    const query = async (text) => ((sql = text), { rows: [row] });
    assert.equal((await exportListings(query, { afterId: 0, limit: 1 })).nextAfterId, 5);
    assert.equal((await exportListings(query, { afterId: 0, limit: 2 })).nextAfterId, null);
    assert.match(sql, /created_by_user_id IS NULL/);
    assert.match(sql, /s\.status = 'active'/);
  });

  it("finds the polish of a listing whose link is missing by the photo stored for it", async () => {
    let sql;
    await exportListings(async (text) => ((sql = text), { rows: [] }), { afterId: 0, limit: 1 });
    assert.match(sql, /COALESCE\(link\.shade_id, photo\.shade_id\)/);
    const [, pattern] = sql.match(/regexp_match\(ia\.storage_url, '([^']+)'\)/);
    const key = (url) => new RegExp(pattern).exec(url)?.[1] ?? null;
    const base = "https://a.blob.core.windows.net/source-images/";
    assert.equal(key(`${base}penelopeluzshopify/9241863389349-e56fd5cb86ae.jpg`), "penelopeluzshopify/9241863389349");
    assert.equal(key(`${base}coloresdecarolbigcartel/blue-moon-e56fd5cb86ae.png`), "coloresdecarolbigcartel/blue-moon");
    assert.equal(key(`${base}other.jpg`), null);
  });

  it("keeps the saved list on the job request, and refuses a malformed one", () => {
    const savedListings = { url: "https://x.blob/c/a.json.gz", productCount: 3, savedAt: "2026-12-30T02:00:00.000Z" };
    const request = buildBulkRunRequest("BeyondPolishShopify");
    assert.deepEqual(parseNormalizedRequest({ ...request, savedListings }).savedListings, savedListings);
    assert.equal(parseNormalizedRequest({ ...request, savedListings: { url: 1 } }), null);
    assert.equal("savedListings" in parseNormalizedRequest(request), false);
  });

  it("fails instead of reading the store when the saved list is gone", async () => {
    const snapshot = { url: "https://x.blob.core.windows.net/raw/a.json.gz", productCount: 3, savedAt: "x" };
    const cache = (snapshotOnly) => createIngestionCatalogCache({ jobId: 1, source: "S", snapshot, snapshotOnly });
    await assert.rejects(cache(true).load());
    assert.equal(await cache(false).load(), null);
  });
});

describe("color copy", () => {
  const SHADES = [
    { listing: "S|1", shadeId: "10", hex: "#111111", model: "hex-detector", writable: true },
    { listing: "S|2", shadeId: "20", hex: "#222222", model: "gpt-5.4-mini-color", writable: true },
    { listing: "S|3", shadeId: "30", hex: "#333333", model: "hex-detector", writable: false },
    { listing: "S|4", shadeId: "40", hex: null, model: null, writable: true },
    { listing: "R|4", shadeId: "41", hex: "#444444", model: "hex-detector", writable: true },
  ];
  const run = async (items, dryRun = false) => {
    const updates = [];
    const statements = [];
    const query = async (sql, params) => ({ rows: SHADES.filter((shade) => params[0].includes(shade.listing)) });
    // The write is made in a transaction, on the client it hands out.
    const transaction = (work) =>
      work({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (!/^\s*UPDATE/.test(sql)) return { rows: [] };
          updates.push(JSON.parse(params[0]));
          return { rows: updates[0].map(({ shadeId }) => ({ shadeId: String(shadeId) })) };
        },
      });
    return { result: await applyHexCopy(query, items, dryRun, transaction), updates, statements };
  };

  it("writes the sender's color to every shade with one of its listings", async () => {
    const { result, updates } = await run([color(["S|1"], "#AAAAAA"), color(["S|4", "R|4"], "#BBBBBB"), color(["S|99"], "#CCCCCC")]);
    assert.deepEqual(result.changes, [
      { shadeId: 10, from: "#111111", to: "#AAAAAA" },
      { shadeId: 40, from: null, to: "#BBBBBB" },
      { shadeId: 41, from: "#444444", to: "#BBBBBB" },
    ]);
    assert.deepEqual([result.received, result.unmatched, result.updated], [3, 1, 3]);
    assert.equal(updates[0][0].model, "gpt-5.4-mini-color");
  });

  it("locks the polishes, in id order, before the write, and the write looks at a thermal's check again", async () => {
    const { statements } = await run([color(["S|4", "R|4"], "#BBBBBB"), color(["S|1"], "#AAAAAA")]);
    assert.equal(statements.length, 2);
    assert.match(statements[0].sql, /^SELECT 1 FROM shade WHERE shade_id = ANY\(\$1::bigint\[\]\) ORDER BY shade_id FOR UPDATE$/);
    assert.deepEqual(statements[0].params, [[10, 40, 41]]);
    assert.match(statements[1].sql, /^\s*UPDATE shade s[\s\S]*AND NOT EXISTS \([\s\S]*shade_extra_color/);
  });

  it("leaves store colors and colors already copied alone, and writes nothing in a dry run", async () => {
    const { result } = await run([color(["S|2"], "#222222"), color(["S|3"], "#AAAAAA")]);
    assert.deepEqual([result.unchanged, result.updated], [2, 0]);
    const dry = await run([color(["S|1"], "#AAAAAA")], true);
    assert.deepEqual([dry.result.updated, dry.updates.length], [1, 0]);
  });

  it("takes the first color when the sender has the polish twice", async () => {
    const { result } = await run([color(["S|1"], "#AAAAAA"), color(["S|1"], "#BBBBBB")]);
    assert.deepEqual(result.changes.map((change) => change.to), ["#AAAAAA"]);
  });

  it("refuses items that are no colors", () => {
    assert.equal(typeof parseHexCopyItems([]), "string");
    assert.equal(typeof parseHexCopyItems([color(["S|1"], "red")]), "string");
    assert.equal(typeof parseHexCopyItems([color(["no source"], "#AAAAAA")]), "string");
    assert.equal(parseHexCopyItems([color(["S|1"], "#aaaaaa")])[0].hex, "#AAAAAA");
  });
});
