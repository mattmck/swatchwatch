/**
 * The two #552 catalog repair jobs against a real Postgres: the retailer code-name repair
 * (lib/retailer-code-names.ts) and the name-key dedupe (lib/name-duplicates.ts). Their SQL cannot
 * be covered by the unit tests, so this seeds two throwaway brands and runs each job as a dry run
 * and then for real.
 *
 * Needs a migrated Postgres, read from DATABASE_URL, else PG* from the environment, else
 * local.settings.json. Everything happens inside ONE transaction that is rolled back at the end
 * (the jobs' own transactions become savepoints), so no row is left behind. Skips when the
 * database cannot be reached, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job), where that fails
 * instead.
 *
 * Run: node --test tests/name-duplicates.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { runNameDuplicateBatch } = require("../dist/lib/name-duplicates");
const { runCodeNameRepairBatch } = require("../dist/lib/retailer-code-names");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

function pgConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 };
  let values = {};
  try {
    values = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    values = {};
  }
  const pick = (key) => process.env[key] || values[key] || undefined;
  return {
    host: pick("PGHOST"),
    port: pick("PGPORT") ? Number(pick("PGPORT")) : undefined,
    database: pick("PGDATABASE"),
    user: pick("PGUSER"),
    password: pick("PGPASSWORD"),
    connectionTimeoutMillis: 5000,
  };
}

/** The jobs' `db`: every statement on the test's one client, a job transaction as a savepoint. */
function savepointDb(client) {
  let depth = 0;
  return {
    query: (sql, params) => client.query(sql, params),
    async transaction(callback) {
      const name = `job_${++depth}`;
      await client.query(`SAVEPOINT ${name}`);
      try {
        const result = await callback(client);
        await client.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        throw error;
      }
    },
  };
}

async function one(client, sql, params) {
  const result = await client.query(sql, params);
  return result.rows[0];
}

async function insertId(client, sql, params) {
  return Number((await one(client, sql, params)).id);
}

test("the #552 repair jobs rename code-named shades and merge same-key duplicates", async (t) => {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch {
    return skipOrFail(t, "the pg module is not installed");
  }
  const client = new Client(pgConfig());
  try {
    await client.connect();
  } catch (error) {
    return skipOrFail(t, `Postgres is not reachable (${error.message})`);
  }

  try {
    await client.query("BEGIN");
    const db = savepointDb(client);
    const tag = `a1-552-${process.pid}-${Date.now()}`;

    const user = (handle, role = "user") =>
      insertId(client, `INSERT INTO app_user (handle, role) VALUES ($1, $2) RETURNING user_id AS id`, [`${tag}-${handle}`, role]);
    const adminUserId = await user("admin", "admin");
    const holderA = await user("holder-a");
    const holderB = await user("holder-b");
    const holderC = await user("holder-c");

    const brand = (name) =>
      insertId(client, `INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [`${name} ${tag}`]);
    const source = (name, metadata) =>
      insertId(
        client,
        `INSERT INTO data_source (name, source_type, enabled, metadata) VALUES ($1, 'api', false, $2::jsonb) RETURNING data_source_id AS id`,
        [`${name} ${tag}`, JSON.stringify(metadata)]
      );
    const shade = (brandId, name, extra = {}) =>
      insertId(
        client,
        `INSERT INTO shade (brand_id, shade_name_canonical, status, catalog_authority, product_category, finishes, vendor_hex,
                            detected_hex, merged_into_shade_id)
         VALUES ($1, $2, $3, $4, $5, $6::text[], $7, $8, $9)
         RETURNING shade_id AS id`,
        [
          brandId,
          name,
          extra.status ?? "active",
          extra.authority ?? "retailer",
          extra.category ?? "color",
          extra.finishes ?? [],
          extra.vendorHex ?? null,
          extra.detectedHex ?? null,
          extra.mergedInto ?? null,
        ]
      );
    const listing = async (dataSourceId, shadeId, externalId, normalized = {}, raw = {}) => {
      const externalProductId = await insertId(
        client,
        `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json)
         VALUES ($1, $2, $3::jsonb, $4::jsonb)
         RETURNING external_product_id AS id`,
        [dataSourceId, `${tag}-${externalId}`, JSON.stringify(raw), JSON.stringify(normalized)]
      );
      await client.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [
        shadeId,
        externalProductId,
      ]);
      return externalProductId;
    };
    const alias = (shadeId, value) =>
      client.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, $2)`, [shadeId, value]);
    const hold = (userId, shadeId, status, quantity = 1) =>
      client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, $4, $3)`, [
        userId,
        shadeId,
        status,
        quantity,
      ]);
    const holding = async (userId, shadeId) =>
      one(client, `SELECT status, quantity::int AS quantity FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [
        userId,
        shadeId,
      ]);
    const shadeRow = (shadeId) =>
      one(
        client,
        `SELECT shade_name_canonical AS name, name_key AS "nameKey", status, review_status AS "reviewStatus",
                merged_into_shade_id::text AS "mergedInto", finishes, vendor_hex AS "vendorHex"
         FROM shade WHERE shade_id = $1`,
        [shadeId]
      );
    // Sorted here, not by the database: its collation decides where "#" goes.
    const aliasesOf = async (shadeId) =>
      (await client.query(`SELECT alias FROM shade_alias WHERE shade_id = $1`, [shadeId])).rows.map((row) => row.alias).sort();
    const swatch = async (shadeId, ownerSourceId, file, type = "source_product") => {
      const imageId = await insertId(
        client,
        `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('source', $1, $2) RETURNING image_id AS id`,
        [ownerSourceId, `https://example.test/${tag}/${file}`]
      );
      const swatchId = await insertId(
        client,
        `INSERT INTO swatch (shade_id, image_id_original, swatch_type) VALUES ($1, $2, $3) RETURNING swatch_id AS id`,
        [shadeId, imageId, type]
      );
      return { imageId, swatchId };
    };
    /** The shade's swatches in display order (functions/polishes.ts): the first is the picture shown. */
    const swatchesOf = async (shadeId) =>
      (
        await client.query(
          `SELECT swatch_id::text AS id, swatch_type AS type
           FROM swatch WHERE shade_id = $1
           ORDER BY COALESCE(swatch_type = 'source_product', false) DESC, swatch_id DESC`,
          [shadeId]
        )
      ).rows.map((row) => ({ swatchId: Number(row.id), type: row.type }));
    const ids = async (sql, params) => (await client.query(sql, params)).rows.map((row) => Number(row.id));

    const brandStore = await source("BrandStore", {});
    const retailer = await source("Retailer", { kind: "retailer" });

    // --- A brand with a code-named retailer shade next to the brand store's own shade -----------
    const zoya = await brand("Zzqa");
    const zoyaName = `Zzqa ${tag}`;
    const merrittStore = await shade(zoya, "Merritt", { authority: "brand_store", finishes: ["creme"], vendorHex: "#aa1122" });
    await listing(brandStore, merrittStore, "merritt-store", { brand: zoyaName, name: "Merritt" });
    const merrittCode = await shade(zoya, "#Zp1300");
    await listing(
      retailer,
      merrittCode,
      "merritt-retailer",
      { brand: zoyaName, name: "#Zp1300", vendorCode: "MERRITT", listingTitle: `${zoyaName} - Merritt 5 Oz. - #Zp1300 .5 oz. - #MERRITT` },
      { vendor: "Zzqa" }
    );
    await alias(merrittCode, "MERRITT");
    const merrittCopyPicture = await swatch(merrittCode, retailer, "merritt-retailer.jpg");
    await hold(holderA, merrittCode, "owned");
    // A hashtag-style name whose title has nothing else: stays.
    const selfie = await shade(zoya, "#Selfie");
    await listing(retailer, selfie, "selfie", { brand: zoyaName, listingTitle: `${zoyaName} - #Selfie` }, { vendor: "Zzqa" });
    // A brand store's own "#code" name is the brand's business.
    const storeCode = await shade(zoya, "#Zp999", { authority: "brand_store" });
    await listing(brandStore, storeCode, "store-code", { brand: zoyaName, name: "#Zp999" });

    // Two codes whose titles give one name are two polishes: neither is renamed, in one batch or two.
    const auroraTitle = (code) => `${zoyaName} - Aurora .5 oz. - #${code} .5 oz.`;
    const auroraA = await shade(zoya, "#Zp2001");
    await listing(retailer, auroraA, "aurora-a", { brand: zoyaName, listingTitle: auroraTitle("Zp2001") }, { vendor: "Zzqa" });
    const auroraB = await shade(zoya, "#Zp2002");
    await listing(retailer, auroraB, "aurora-b", { brand: zoyaName, listingTitle: auroraTitle("Zp2002") }, { vendor: "Zzqa" });
    // A line or collection in place of the name is never taken as one.
    const lineOnly = await shade(zoya, "#Zp3001");
    await listing(
      retailer,
      lineOnly,
      "line-only",
      { brand: zoyaName, listingTitle: `${zoyaName} - Fall 2024 - #Zp3001` },
      { vendor: "Zzqa" }
    );

    // The name is taken by a shade with another code: two polishes, unless the code is a SKU of that
    // shade's brand-store listing.
    const leatherTitle = (name, code) => `${zoyaName} - ${name} .5 oz. - #${code} .5 oz.`;
    const vinylStore = await shade(zoya, "Vinyl", { authority: "brand_store" });
    await alias(vinylStore, "Zp4000");
    await listing(brandStore, vinylStore, "vinyl-store", { brand: zoyaName, name: "Vinyl", variants: [{ sku: "ZP4001" }] });
    const vinylCode = await shade(zoya, "#Zp4001");
    await listing(retailer, vinylCode, "vinyl", { brand: zoyaName, listingTitle: leatherTitle("Vinyl", "Zp4001") }, { vendor: "Zzqa" });
    const suedeStore = await shade(zoya, "Suede", { authority: "brand_store" });
    await alias(suedeStore, "Zp5000");
    await listing(brandStore, suedeStore, "suede-store", { brand: zoyaName, name: "Suede", variants: [{ sku: "ZP5009" }] });
    const suedeCode = await shade(zoya, "#Zp5001");
    await listing(retailer, suedeCode, "suede", { brand: zoyaName, listingTitle: leatherTitle("Suede", "Zp5001") }, { vendor: "Zzqa" });

    const repairOptions = { afterShadeId: merrittStore - 1, limit: 1000, adminUserId };
    const dryRepair = await runCodeNameRepairBatch(db, { ...repairOptions, dryRun: true });
    assert.equal(dryRepair.dryRun, true);
    assert.equal(dryRepair.scanned, 8);
    const onlyA = await runCodeNameRepairBatch(db, { afterShadeId: auroraA - 1, limit: 1, adminUserId, dryRun: true });
    assert.deepEqual(
      onlyA.skipped.map(({ shadeId, reason }) => ({ shadeId, reason })),
      [{ shadeId: auroraA, reason: "name_shared_by_code_shades" }],
      "the other code-named shade is in the next batch"
    );
    assert.equal(dryRepair.renamed, 2);
    assert.deepEqual(dryRepair.changedShadeIds, []);
    assert.equal((await shadeRow(merrittCode)).name, "#Zp1300", "a dry run changes nothing");

    const repair = await runCodeNameRepairBatch(db, { ...repairOptions, dryRun: false });
    assert.deepEqual(
      repair.renames.map(({ shadeId, fromName, toName, vendorCode, holders, sameNameShadeIds }) => ({
        shadeId, fromName, toName, vendorCode, holders, sameNameShadeIds,
      })),
      [{ shadeId: merrittCode, fromName: "#Zp1300", toName: "Merritt", vendorCode: "Zp1300", holders: 1, sameNameShadeIds: [merrittStore] },
        { shadeId: vinylCode, fromName: "#Zp4001", toName: "Vinyl", vendorCode: "Zp4001", holders: 0, sameNameShadeIds: [vinylStore] }]
    );
    assert.deepEqual(dryRepair.renames, repair.renames, "the dry run reports exactly what the run does");
    assert.equal(repair.renamedWithSameNameShade, 2);
    assert.equal(repair.nextAfterShadeId, null);
    assert.deepEqual(
      repair.skipped.map(({ shadeId, reason }) => ({ shadeId, reason })),
      [
        { shadeId: selfie, reason: "title_not_parsed" },
        { shadeId: storeCode, reason: "brand_store_listing" },
        { shadeId: auroraA, reason: "name_shared_by_code_shades" },
        { shadeId: auroraB, reason: "name_shared_by_code_shades" },
        { shadeId: lineOnly, reason: "generic_name" },
        { shadeId: suedeCode, reason: "name_shared_by_code_shades" },
      ]
    );
    assert.deepEqual(repair.changedShadeIds, [merrittCode, vinylCode]);
    assert.deepEqual(repair.affectedUserIds, [holderA]);
    const renamed = await shadeRow(merrittCode);
    assert.equal(renamed.name, "Merritt");
    assert.equal(renamed.nameKey, "merritt");
    assert.equal(renamed.mergedInto, null, "the repair never merges");
    assert.deepEqual(await aliasesOf(merrittCode), ["#Zp1300", "MERRITT", "Zp1300"]);
    const correctAudit = await one(
      client,
      `SELECT changes FROM admin_audit_event WHERE actor_user_id = $1 AND action = 'shade.catalog_correct' ORDER BY admin_audit_event_id`,
      [adminUserId]
    );
    assert.deepEqual(correctAudit.changes.name, { from: "#Zp1300", to: "Merritt" });
    const again = await runCodeNameRepairBatch(db, { ...repairOptions, dryRun: false });
    assert.equal(again.renamed, 0, "idempotent");

    // --- A brand with the #552 duplicate shapes ------------------------------------------------
    const ilnp = await brand("Ilnq");
    // 1. Brand-store shade + a retailer copy (ILNP "Curtain Call" 13716 / 14476).
    const curtainStore = await shade(ilnp, "Curtain Call", { authority: "brand_store", finishes: ["holographic"], vendorHex: "#102030" });
    const curtainStoreListing = await listing(brandStore, curtainStore, "curtain-store", { name: "Curtain Call" });
    const curtainStorePicture = await swatch(curtainStore, brandStore, "curtain-store.jpg");
    const curtainCopy = await shade(ilnp, "Curtain  call", { finishes: ["shimmer"], vendorHex: "#ffffff" });
    const curtainCopyListing = await listing(retailer, curtainCopy, "curtain-retailer", { name: "Curtain Call" });
    await alias(curtainCopy, "ILNP4477");
    await hold(holderA, curtainCopy, "owned");
    // Owned twice on the copy, wished for three times on the survivor: two bottles, not five.
    await hold(holderB, curtainCopy, "owned", 2);
    await hold(holderB, curtainStore, "wishlist", 3);
    const skuId = await insertId(
      client,
      `INSERT INTO sku (brand_id, shade_id, product_name) VALUES ($1, $2, 'Curtain Call 12ml') RETURNING sku_id AS id`,
      [ilnp, curtainCopy]
    );
    // The retailer's own picture (newer than the brand store's) and a second link to the image the
    // brand store already shows.
    const curtainCopyPicture = await swatch(curtainCopy, retailer, "curtain-retailer.jpg");
    const curtainCopySamePicture = await insertId(
      client,
      `INSERT INTO swatch (shade_id, image_id_original, swatch_type) VALUES ($1, $2, 'source_product') RETURNING swatch_id AS id`,
      [curtainCopy, curtainStorePicture.imageId]
    );
    const evalSampleId = await insertId(
      client,
      `INSERT INTO bottle_eval_sample (shade_id, created_by_user_id) VALUES ($1, $2) RETURNING sample_id AS id`,
      [curtainCopy, adminUserId]
    );
    const labelId = await insertId(
      client,
      `INSERT INTO color_training_sample (shade_id, hex, source_type, training_status) VALUES ($1, '#123456', 'manual', 'approved') RETURNING training_sample_id AS id`,
      [curtainCopy]
    );
    // 2. Two retailer copies that differ only in the apostrophe: the held one survives.
    const dollStraight = await shade(ilnp, "You're A Doll");
    const dollCurly = await shade(ilnp, "You\u2019re a Doll");
    await hold(holderA, dollCurly, "owned");
    // 3. Two brand-store shades with one key: the store's own business.
    const redOne = await shade(ilnp, "Big Apple Red", { authority: "brand_store" });
    await listing(brandStore, redOne, "red-one", { name: "Big Apple Red" });
    const redTwo = await shade(ilnp, "Big Apple Red!", { authority: "brand_store" });
    await listing(brandStore, redTwo, "red-two", { name: "Big Apple Red!" });
    // 4. Retailer copies with different vendor codes and a brand-store shade without one.
    const twinStore = await shade(ilnp, "Twin", { authority: "brand_store" });
    const twinLacquer = await shade(ilnp, "Twin");
    await alias(twinLacquer, "NLN25");
    const twinShine = await shade(ilnp, "TWIN");
    await alias(twinShine, "ISLN25");
    // 5. An excluded copy and another category are never folded in.
    const soloStore = await shade(ilnp, "Solo", { authority: "brand_store" });
    const soloExcluded = await shade(ilnp, "Solo", { status: "excluded" });
    const topStore = await shade(ilnp, "Glossy", { authority: "brand_store", category: "top_coat" });
    const topCopy = await shade(ilnp, "Glossy");
    // 6. One user photographed both copies: an inventory row holds one nail photo, so the copy stays.
    const photoStore = await shade(ilnp, "Photo Finish", { authority: "brand_store" });
    const photoCopy = await shade(ilnp, "Photo finish", { finishes: ["glitter"] });
    const photoTwin = await shade(ilnp, "Photo Finish", { finishes: ["creme"] });
    const nailPhoto = async (userId, shadeId, file) => {
      const itemId = await insertId(
        client,
        `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned') RETURNING inventory_item_id AS id`,
        [userId, shadeId]
      );
      const imageId = await insertId(
        client,
        `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', $1, $2) RETURNING image_id AS id`,
        [userId, `https://example.test/${tag}/${file}`]
      );
      await client.query(`INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`, [
        itemId,
        imageId,
      ]);
      return itemId;
    };
    const photoStoreItem = await nailPhoto(holderA, photoStore, "nail-store.jpg");
    const photoCopyItem = await nailPhoto(holderA, photoCopy, "nail-copy.jpg");
    // 7. One key is not enough: another color, another product line, another word break, and a
    //    short vendor code each keep the copy.
    const farStore = await shade(ilnp, "Far Out", { authority: "brand_store", detectedHex: "#B01030" });
    const farCopy = await shade(ilnp, "Far Out", { detectedHex: "#1040B0" });
    const lineStore = await shade(ilnp, "Line Up", { authority: "brand_store" });
    await listing(brandStore, lineStore, "line-store", { name: "Line Up", productLine: "Nail Lacquer" });
    const lineCopy = await shade(ilnp, "Line Up");
    await listing(retailer, lineCopy, "line-retailer", { name: "Line Up", productLine: "Infinite Shine" });
    const dreamStore = await shade(ilnp, "Day Dream", { authority: "brand_store" });
    const dreamCopy = await shade(ilnp, "Daydream");
    const cherryStore = await shade(ilnp, "Cherry", { authority: "brand_store" });
    await alias(cherryStore, "401");
    const cherryCopy = await shade(ilnp, "Cherry");
    await alias(cherryCopy, "402");
    // 8. A copy an older shade was merged into, with every kind of inventory collision.
    const chainStore = await shade(ilnp, "Chain Reaction", { authority: "brand_store", detectedHex: "#336699" });
    const chainCopy = await shade(ilnp, "Chain reaction", { detectedHex: "#35689C" });
    await listing(retailer, chainCopy, "chain-retailer", { name: "Chain Reaction", productLine: "Nail Polish" });
    const chainOld = await shade(ilnp, "Chain Reaction (old)", { status: "excluded", mergedInto: chainCopy });
    await hold(holderA, chainCopy, "owned", 2); //   owned + owned: bottles add up
    await hold(holderA, chainStore, "owned", 1);
    await hold(holderB, chainCopy, "archived", 5); // archived + owned: the owned row's count stays
    await hold(holderB, chainStore, "owned", 1);
    await hold(holderC, chainCopy, "wishlist", 4); // no row on the survivor: moved as it is
    // 9. The code on the copy is a SKU of the brand store's own listing: one polish. The same SKU on
    //    a retailer's listing of the brand-store shade proves nothing.
    const skuStore = await shade(ilnp, "Liquid Leather", { authority: "brand_store" });
    await alias(skuStore, "70576");
    await listing(brandStore, skuStore, "leather-store", { name: "Liquid Leather", variants: [{ sku: null }, { sku: " 41031 " }] });
    const skuCopy = await shade(ilnp, "Liquid Leather");
    await alias(skuCopy, "41031");
    const retailSkuStore = await shade(ilnp, "Tropic Heat", { authority: "brand_store" });
    await alias(retailSkuStore, "84903");
    await listing(brandStore, retailSkuStore, "tropic-store", { name: "Tropic Heat", variants: "none" });
    await listing(retailer, retailSkuStore, "tropic-retailer", { name: "Tropic Heat", variants: [{ sku: "41097" }] });
    const retailSkuCopy = await shade(ilnp, "Tropic Heat");
    await alias(retailSkuCopy, "41097");
    // 10. Shades from before listings were recorded carry the default 'brand_store' authority with no
    //     brand-store listing: they fold into the one that has it, or into one copy when none has.
    const legacyBare = await shade(ilnp, "Nightshade", { authority: "brand_store" });
    const legacyStore = await shade(ilnp, "Nightshade", { authority: "brand_store" });
    await listing(brandStore, legacyStore, "nightshade-store", { name: "Nightshade" });
    const legacyRetail = await shade(ilnp, "Nightshade", { authority: "brand_store" });
    await listing(retailer, legacyRetail, "nightshade-retailer", { name: "Nightshade" });
    const orphanOne = await shade(ilnp, "162 Miss Satin", { authority: "brand_store" });
    const orphanTwo = await shade(ilnp, "162 Miss Satin", { authority: "brand_store" });
    // 11. A survivor without finishes takes the copy's; copies that disagree, a list an admin left
    //     empty and a survivor with its own keep it as it is.
    const appleStore = await shade(ilnp, "Apple Tart", { authority: "brand_store" });
    const appleCopy = await shade(ilnp, "Apple Tart", { finishes: ["creme", "shimmer"] });
    const appleTwin = await shade(ilnp, "Apple Tart", { finishes: ["shimmer", "creme"] });
    const lilacStore = await shade(ilnp, "Lilac It", { authority: "brand_store" });
    const lilacCreme = await shade(ilnp, "Lilac It", { finishes: ["creme"] });
    const lilacGlitter = await shade(ilnp, "Lilac It", { finishes: ["glitter"] });
    const rubyStore = await shade(ilnp, "Ruby Slippers", { authority: "brand_store" });
    await client.query(`UPDATE shade SET finishes_source = 'admin' WHERE shade_id = $1`, [rubyStore]);
    const rubyCopy = await shade(ilnp, "Ruby Slippers", { finishes: ["glitter"] });
    // 11b. A survivor without a color takes the copy's (#912), one per survivor; its own never changes.
    const mossStore = await shade(ilnp, "Moss Code", { authority: "brand_store" });
    const mossCopy = await shade(ilnp, "Moss Code", { detectedHex: "#446633", vendorHex: "#445533" });
    await client.query(
      `UPDATE shade SET detected_hex_confidence = 0.9, detected_hex_method = 'vision-direct', detected_hex_model = 'm1',
              detected_hex_prompt_version = 'p1', detected_hex_at = '2026-12-01T00:00:00Z', name_hex = '#00ff00' WHERE shade_id = $1`,
      [mossCopy]
    );
    const mossTwin = await shade(ilnp, "Moss Code", { detectedHex: "#456734" });
    const guessStore = await shade(ilnp, "Guess Again", { authority: "brand_store" });
    const guessCopy = await shade(ilnp, "Guess Again");
    await client.query(`UPDATE shade SET name_hex = '#abcdef' WHERE shade_id = $1`, [guessCopy]);
    // 12. Names in another script, or made of symbols, never share a key.
    for (const name of ["\u685c 01", "\u6885 01", "<3", "</3", "C++", "C#"]) await shade(ilnp, name);

    const dedupeOptions = { afterBrandId: ilnp - 1, limit: 100, adminUserId };
    const dryDedupe = await runNameDuplicateBatch(db, { ...dedupeOptions, dryRun: true });
    assert.equal(dryDedupe.dryRun, true);
    assert.equal(dryDedupe.merged, 16);
    assert.deepEqual((await shadeRow(appleStore)).finishes, [], "a dry run writes no finish");
    assert.deepEqual(dryDedupe.changedShadeIds, []);
    assert.equal((await shadeRow(curtainCopy)).mergedInto, null, "a dry run changes nothing");
    assert.equal(
      Number((await one(client, `SELECT count(*) AS n FROM user_inventory_item WHERE shade_id = $1`, [curtainCopy])).n),
      2
    );

    const dedupe = await runNameDuplicateBatch(db, { ...dedupeOptions, dryRun: false });
    assert.equal(dedupe.scannedBrands, 1);
    assert.equal(dedupe.duplicateGroups, 20);
    assert.deepEqual(
      dedupe.merges.map(({ sourceShadeId, targetShadeId, reason }) => ({ sourceShadeId, targetShadeId, reason })),
      [
        { sourceShadeId: curtainCopy, targetShadeId: curtainStore, reason: "brand_store_shade" },
        { sourceShadeId: dollStraight, targetShadeId: dollCurly, reason: "retailer_copy" },
        { sourceShadeId: photoTwin, targetShadeId: photoStore, reason: "brand_store_shade" },
        { sourceShadeId: chainCopy, targetShadeId: chainStore, reason: "brand_store_shade" },
        { sourceShadeId: skuCopy, targetShadeId: skuStore, reason: "brand_store_shade" },
        { sourceShadeId: legacyBare, targetShadeId: legacyStore, reason: "brand_store_shade" },
        { sourceShadeId: legacyRetail, targetShadeId: legacyStore, reason: "brand_store_shade" },
        { sourceShadeId: orphanTwo, targetShadeId: orphanOne, reason: "retailer_copy" },
        { sourceShadeId: appleCopy, targetShadeId: appleStore, reason: "brand_store_shade" },
        { sourceShadeId: appleTwin, targetShadeId: appleStore, reason: "brand_store_shade" },
        { sourceShadeId: lilacCreme, targetShadeId: lilacStore, reason: "brand_store_shade" },
        { sourceShadeId: lilacGlitter, targetShadeId: lilacStore, reason: "brand_store_shade" },
        { sourceShadeId: rubyCopy, targetShadeId: rubyStore, reason: "brand_store_shade" },
        { sourceShadeId: mossCopy, targetShadeId: mossStore, reason: "brand_store_shade" },
        { sourceShadeId: mossTwin, targetShadeId: mossStore, reason: "brand_store_shade" },
        { sourceShadeId: guessCopy, targetShadeId: guessStore, reason: "brand_store_shade" },
      ]
    );
    // Written once: the second agreeing copy finds the finish already there.
    assert.deepEqual(
      dedupe.merges.filter((merge) => merge.copiedFinishes || merge.review.some((flag) => flag.startsWith("finish")))
        .map((merge) => [merge.sourceShadeId, merge.copiedFinishes, merge.review.filter((flag) => flag.startsWith("finish"))]),
      [
        [photoTwin, ["creme"], ["finish_copied"]],
        [appleCopy, ["creme", "shimmer"], ["finish_copied"]],
        [lilacCreme, null, ["finishes_disagree"]],
        [lilacGlitter, null, ["finishes_disagree"]],
      ]
    );
    assert.deepEqual((await shadeRow(appleStore)).finishes, ["creme", "shimmer"]);
    assert.deepEqual((await shadeRow(lilacStore)).finishes, []);
    assert.deepEqual((await shadeRow(rubyStore)).finishes, []);
    assert.deepEqual(
      dedupe.merges.filter((merge) => merge.copiedColor || merge.review.includes("color_copied"))
        .map((merge) => [merge.sourceShadeId, merge.copiedColor, merge.review.includes("color_copied")]),
      [
        [mossCopy, { from: "detected", hex: "#446633" }, true],
        [guessCopy, { from: "name", hex: "#abcdef" }, true],
      ]
    );
    assert.deepEqual(
      await one(
        client,
        `SELECT vendor_hex AS vendor, detected_hex AS detected, name_hex AS name, detected_hex_confidence::float8 AS confidence,
                detected_hex_method AS method, detected_hex_model AS model, detected_hex_prompt_version AS prompt, detected_hex_at AS at
         FROM shade WHERE shade_id = $1`,
        [mossStore]
      ),
      {
        vendor: null, detected: "#446633", name: null, confidence: 0.9, method: "vision-direct", model: "m1", prompt: "p1",
        at: new Date("2026-12-01T00:00:00Z"),
      }
    );
    assert.equal((await one(client, `SELECT name_hex AS hex FROM shade WHERE shade_id = $1`, [guessStore])).hex, "#abcdef");
    assert.deepEqual(
      dedupe.merges.filter((merge) => merge.review.includes("no_store_listing")).map((merge) => merge.sourceShadeId),
      [legacyBare, legacyRetail, orphanTwo]
    );
    assert.deepEqual(
      dedupe.merges.filter((merge) => merge.review.includes("store_sku_match")).map((merge) => merge.sourceShadeId),
      [skuCopy]
    );
    assert.deepEqual(dryDedupe.merges, dedupe.merges, "the dry run reports exactly what the run does");
    // Each merge row shows both shades, so a dry run can be vetted before a real one.
    const chainMerge = dedupe.merges[3];
    assert.deepEqual(chainMerge.source, {
      detectedHex: "#35689C", finishes: [], holders: 3, owners: 1, productLines: ["Nail Polish"],
    });
    assert.deepEqual(chainMerge.target, { detectedHex: "#336699", finishes: [], holders: 2, owners: 2, productLines: [] });
    assert.ok(chainMerge.hexDistance > 0 && chainMerge.hexDistance < 0.05, String(chainMerge.hexDistance));
    assert.deepEqual(dedupe.merges[0].source.finishes, ["shimmer"]);
    assert.deepEqual(dedupe.merges[0].target.finishes, ["holographic"]);
    assert.equal(dedupe.merges[0].hexDistance, null);
    assert.equal(dedupe.merged, 16);
    assert.equal(dedupe.mergedIntoBrandStoreShades, 14);
    assert.equal(dedupe.inventoryRowsMoved, 2, "holder A's Curtain Call and holder C's Chain Reaction");
    assert.equal(dedupe.inventoryRowsCombined, 3, "holder B's Curtain Call, holders A and B's Chain Reaction");
    assert.equal(dedupe.mergeChainsRepointed, 1);
    assert.equal(dryDedupe.inventoryRowsCombined, 3);
    assert.equal(dryDedupe.mergeChainsRepointed, 1);
    assert.equal(dedupe.listingsMoved, 3, "Curtain Call, Chain Reaction and Nightshade");
    assert.equal(dedupe.evalSamplesMoved, 2);
    assert.equal(dedupe.nextAfterBrandId, null);
    assert.deepEqual(
      dedupe.keptShades.map(({ shadeId, targetShadeId, reason }) => ({ shadeId, targetShadeId, reason })),
      [
        { shadeId: twinLacquer, targetShadeId: twinStore, reason: "vendor_code_differs" },
        { shadeId: twinShine, targetShadeId: twinStore, reason: "vendor_code_differs" },
        { shadeId: topCopy, targetShadeId: topStore, reason: "category_mismatch" },
        { shadeId: photoCopy, targetShadeId: photoStore, reason: "nail_photos_on_both" },
        { shadeId: farCopy, targetShadeId: farStore, reason: "color_differs" },
        { shadeId: lineCopy, targetShadeId: lineStore, reason: "product_line_differs" },
        { shadeId: dreamCopy, targetShadeId: dreamStore, reason: "name_differs" },
        { shadeId: cherryCopy, targetShadeId: cherryStore, reason: "vendor_code_differs" },
        { shadeId: retailSkuCopy, targetShadeId: retailSkuStore, reason: "vendor_code_differs" },
      ]
    );
    assert.deepEqual(dryDedupe.keptShades, dedupe.keptShades, "the dry run reports the same kept shades");
    assert.deepEqual(
      await ids(`SELECT inventory_item_id AS id FROM inventory_nail_photo WHERE inventory_item_id = ANY($1::bigint[]) ORDER BY 1`, [
        [photoStoreItem, photoCopyItem],
      ]),
      [photoStoreItem, photoCopyItem],
      "both nail photos are still there"
    );
    assert.deepEqual(
      dedupe.skippedGroups.map(({ shadeIds, reason }) => ({ shadeIds, reason })),
      [{ shadeIds: [redOne, redTwo], reason: "several_brand_store_shades" }]
    );
    assert.deepEqual(
      dedupe.changedShadeIds,
      [
        curtainStore, curtainCopy, dollStraight, dollCurly, photoStore, photoTwin, chainStore, chainCopy, skuStore, skuCopy,
        legacyBare, legacyStore, legacyRetail, orphanOne, orphanTwo,
        appleStore, appleCopy, appleTwin, lilacStore, lilacCreme, lilacGlitter, rubyStore, rubyCopy, mossStore, mossCopy, mossTwin, guessStore, guessCopy,
      ].sort((a, b) => a - b)
    );
    assert.deepEqual(dedupe.affectedUserIds, [holderA, holderB, holderC].sort((a, b) => a - b));

    // The copy is retired, never deleted; the survivor's catalog data is untouched (#224).
    const retired = await shadeRow(curtainCopy);
    assert.equal(retired.mergedInto, String(curtainStore));
    assert.equal(retired.status, "excluded");
    assert.equal(retired.reviewStatus, "merged");
    const survivor = await shadeRow(curtainStore);
    assert.equal(survivor.name, "Curtain Call");
    assert.deepEqual(survivor.finishes, ["holographic"]);
    assert.equal(survivor.vendorHex, "#102030");
    assert.equal(survivor.status, "active");

    // Inventory, listings, barcodes' SKU, catalog image and eval-sample references follow.
    const inventory = (
      await client.query(`SELECT user_id::text AS "userId", status FROM user_inventory_item WHERE shade_id = $1 ORDER BY user_id`, [curtainStore])
    ).rows;
    assert.deepEqual(inventory, [
      { userId: String(holderA), status: "owned" },
      { userId: String(holderB), status: "owned" },
    ]);
    assert.equal(Number((await one(client, `SELECT count(*) AS n FROM user_inventory_item WHERE shade_id = $1`, [curtainCopy])).n), 0);
    // Quantities: added only when both rows have one status; otherwise the kept status's row decides.
    assert.deepEqual(await holding(holderB, curtainStore), { status: "owned", quantity: 2 });
    assert.deepEqual(await holding(holderA, chainStore), { status: "owned", quantity: 3 });
    assert.deepEqual(await holding(holderB, chainStore), { status: "owned", quantity: 1 });
    assert.deepEqual(await holding(holderC, chainStore), { status: "wishlist", quantity: 4 });
    assert.equal(Number((await one(client, `SELECT count(*) AS n FROM user_inventory_item WHERE shade_id = $1`, [chainCopy])).n), 0);
    // No merge pointer ends on a retired row: the shade merged into the copy earlier follows it.
    assert.equal((await shadeRow(chainCopy)).mergedInto, String(chainStore));
    assert.equal((await shadeRow(chainOld)).mergedInto, String(chainStore));
    assert.deepEqual(
      await ids(`SELECT external_product_id AS id FROM shade_source_product WHERE shade_id = $1 ORDER BY 1`, [curtainStore]),
      [curtainStoreListing, curtainCopyListing]
    );
    assert.equal(Number((await one(client, `SELECT shade_id AS id FROM sku WHERE sku_id = $1`, [skuId])).id), curtainStore);
    // The catalog image moves, but the brand store's picture stays the one shown: the retailer's
    // arrives as a gallery image, and its second link to the brand's own image is dropped.
    assert.deepEqual(await swatchesOf(curtainStore), [
      { swatchId: curtainStorePicture.swatchId, type: "source_product" },
      { swatchId: curtainCopyPicture.swatchId, type: "source_gallery" },
    ]);
    assert.equal((await client.query(`SELECT 1 FROM swatch WHERE swatch_id = $1`, [curtainCopySamePicture])).rowCount, 0);
    assert.equal((await client.query(`SELECT 1 FROM image_asset WHERE image_id = $1`, [curtainStorePicture.imageId])).rowCount, 1);
    assert.equal(Number((await one(client, `SELECT shade_id AS id FROM bottle_eval_sample WHERE sample_id = $1`, [evalSampleId])).id), curtainStore);
    assert.equal(Number((await one(client, `SELECT shade_id AS id FROM color_training_sample WHERE training_sample_id = $1`, [labelId])).id), curtainStore);
    assert.deepEqual(await aliasesOf(curtainStore), ["Curtain  call", "ILNP4477"]);

    assert.equal((await shadeRow(dollStraight)).mergedInto, String(dollCurly));
    for (const untouched of [
      redOne, redTwo, twinStore, twinLacquer, twinShine, soloStore, soloExcluded, topStore, topCopy, photoStore, photoCopy,
      farStore, farCopy, lineStore, lineCopy, dreamStore, dreamCopy, cherryStore, cherryCopy, retailSkuStore, retailSkuCopy,
    ]) {
      assert.equal((await shadeRow(untouched)).mergedInto, null, `shade ${untouched} stays`);
    }
    const mergeAudits = await client.query(
      `SELECT changes FROM admin_audit_event WHERE actor_user_id = $1 AND action = 'shade.catalog_merge' ORDER BY admin_audit_event_id`,
      [adminUserId]
    );
    assert.deepEqual(
      mergeAudits.rows.map((row) => [row.changes.sourceShadeId, row.changes.targetShadeId]),
      [
        [curtainCopy, curtainStore],
        [dollStraight, dollCurly],
        [photoTwin, photoStore],
        [chainCopy, chainStore],
        [skuCopy, skuStore],
        [legacyBare, legacyStore],
        [legacyRetail, legacyStore],
        [orphanTwo, orphanOne],
        [appleCopy, appleStore],
        [appleTwin, appleStore],
        [lilacCreme, lilacStore],
        [lilacGlitter, lilacStore],
        [rubyCopy, rubyStore],
        [mossCopy, mossStore],
        [mossTwin, mossStore],
        [guessCopy, guessStore],
      ]
    );
    assert.deepEqual(
      mergeAudits.rows.map((row) => row.changes.copiedFinishes).filter(Boolean),
      [["creme"], ["creme", "shimmer"]],
      "the audit names the finish only where it was written"
    );
    assert.deepEqual(mergeAudits.rows.map((row) => row.changes.copiedColor).filter(Boolean), [
      { from: "detected", hex: "#446633" },
      { from: "name", hex: "#abcdef" },
    ]);
    assert.equal(mergeAudits.rows[3].changes.mergeChainsRepointed, 1);

    const rerun = await runNameDuplicateBatch(db, { ...dedupeOptions, dryRun: false });
    assert.equal(rerun.merged, 0, "idempotent");

    // An admin approves one pair the color check kept apart: only that pair is touched, wherever the
    // cursor stands, and a pair that is no duplicate is handed back.
    const pairOptions = { ...dedupeOptions, afterBrandId: 999999999, approvedPairs: [[farCopy, farStore], [merrittStore, farStore]] };
    const dryPair = await runNameDuplicateBatch(db, { ...pairOptions, dryRun: true });
    assert.equal((await shadeRow(farCopy)).mergedInto, null, "a dry run changes nothing");
    const pairRun = await runNameDuplicateBatch(db, { ...pairOptions, dryRun: false });
    assert.deepEqual(dryPair.merges, pairRun.merges);
    assert.deepEqual(
      pairRun.merges.map(({ sourceShadeId, targetShadeId, review }) => [sourceShadeId, targetShadeId, review.includes("color_approved")]),
      [[farCopy, farStore, true]]
    );
    assert.deepEqual([pairRun.keptShades, pairRun.skippedGroups, pairRun.nextAfterBrandId], [[], [], null]);
    assert.deepEqual(pairRun.unmatchedPairs, [{ shadeIds: [merrittStore, farStore] }]);
    assert.equal((await shadeRow(farCopy)).mergedInto, String(farStore));
    assert.equal((await shadeRow(cherryCopy)).mergedInto, null, "no other pair is touched");
    assert.equal((await shadeRow(merrittCode)).mergedInto, null, "nor another brand's duplicates");
    const pairAudit = await one(
      client,
      `SELECT changes FROM admin_audit_event WHERE actor_user_id = $1 AND action = 'shade.catalog_merge' ORDER BY admin_audit_event_id DESC LIMIT 1`,
      [adminUserId]
    );
    assert.equal(pairAudit.changes.colorApproved, true);
    assert.equal(mergeAudits.rows.some((row) => row.changes.colorApproved), false);

    // The repaired Zzqa shade is now a plain same-key duplicate of the brand store's shade.
    const zoyaDedupe = await runNameDuplicateBatch(db, { afterBrandId: zoya - 1, limit: 1, adminUserId, dryRun: false });
    assert.deepEqual(
      zoyaDedupe.merges.map(({ sourceShadeId, targetShadeId, reason }) => ({ sourceShadeId, targetShadeId, reason })),
      [
        { sourceShadeId: merrittCode, targetShadeId: merrittStore, reason: "brand_store_shade" },
        { sourceShadeId: vinylCode, targetShadeId: vinylStore, reason: "brand_store_shade" },
      ]
    );
    assert.equal(zoyaDedupe.nextAfterBrandId, zoya, "a full batch hands back a cursor");
    assert.equal((await shadeRow(merrittStore)).vendorHex, "#aa1122");
    // A survivor without a product image takes the copy's.
    assert.deepEqual(await swatchesOf(merrittStore), [{ swatchId: merrittCopyPicture.swatchId, type: "source_product" }]);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
});
