/**
 * The split brand cleanup (lib/split-brands.ts) against a real Postgres: which brands count as a
 * spelling of another, and what a merge moves. Same setup as name-duplicates.e2e.test.cjs:
 * everything happens in one transaction that is rolled back, and it skips without a database
 * unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/split-brands.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { runSplitBrandBatch } = require("../dist/lib/split-brands");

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

/** The job's `db`: every statement on the test's one client, a job transaction as a savepoint. */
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

test("shades under an old brand spelling merge into the brand's own", async (t) => {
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
    const tag = `split-${process.pid}-${Date.now()}`;
    const insertId = async (sql, params) => Number((await client.query(sql, params)).rows[0].id);
    const user = (handle, role = "user") =>
      insertId(`INSERT INTO app_user (handle, role) VALUES ($1, $2) RETURNING user_id AS id`, [`${tag}-${handle}`, role]);
    const brand = (name) => insertId(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [`${name} ${tag}`]);
    const source = (name, metadata) =>
      insertId(
        `INSERT INTO data_source (name, source_type, enabled, metadata) VALUES ($1, 'api', false, $2::jsonb) RETURNING data_source_id AS id`,
        [`${name} ${tag}`, JSON.stringify(metadata)]
      );
    const shade = (brandId, name) =>
      insertId(
        `INSERT INTO shade (brand_id, shade_name_canonical, status, product_category) VALUES ($1, $2, 'active', 'color') RETURNING shade_id AS id`,
        [brandId, name]
      );
    const hold = (userId, shadeId, status, quantity) =>
      client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, $3, $4)`, [
        userId,
        shadeId,
        quantity,
        status,
      ]);
    const holdings = async (userId) =>
      (
        await client.query(
          `SELECT shade_id::int AS "shadeId", status, quantity::int AS quantity FROM user_inventory_item WHERE user_id = $1`,
          [userId]
        )
      ).rows;

    const adminUserId = await user("admin", "admin");
    const mover = await user("mover");
    const both = await user("both");

    const old = await brand("CG");
    const real = await brand("China Glaze");
    const notASpelling = await brand("Retailer Spelling");
    const torn = await brand("Torn");
    const homeless = await brand("Homeless");
    const oldTwo = await brand("CG Two");
    // The alias key's case and spacing do not matter; a retailer's aliases do not count; a spelling
    // two stores give to different brands is left alone.
    const store = await source("Store", { vendorAliases: { [` cg   ${tag}`]: `china glaze ${tag}`, [`CG Two ${tag}`]: `China Glaze ${tag}`, [`Torn ${tag}`]: `China Glaze ${tag}`, [`Homeless ${tag}`]: `No Such Brand ${tag}` } });
    const otherStore = await source("Other store", { vendorAliases: { [`Torn ${tag}`]: `CG ${tag}` } });
    await source("Retailer", { kind: "retailer", vendorAliases: { [`Retailer Spelling ${tag}`]: `China Glaze ${tag}` } });
    await source("Odd", { vendorAliases: "not an object" });

    const oldCabana = await shade(old, "CABANA CLUB");
    const realCabana = await shade(real, "Cabana Club");
    const oldOnly = await shade(old, "Only Under CG");
    const oldTwice = await shade(old, "Twice");
    const twiceA = await shade(real, "Twice");
    const twiceB = await shade(real, "TWICE");
    const retailerShade = await shade(notASpelling, "Cabana Club");
    const tornShade = await shade(torn, "Cabana Club");

    await shade(homeless, "Cabana Club");
    // A shop's default name is no spelling, whatever its alias says.
    const defaultName = await insertId(
      `INSERT INTO brand (name_canonical) VALUES ('My Store')
       ON CONFLICT (name_canonical) DO UPDATE SET name_canonical = EXCLUDED.name_canonical RETURNING brand_id AS id`
    );
    const defaultNameShade = await shade(defaultName, "Cabana Club");
    await source("Default name", { vendorAliases: { "My Store": `China Glaze ${tag}` } });
    // Kept: the store lists both shades; another brand's store lists the old one. The third is only
    // under the second spelling and merges too.
    const product = async (sourceId, shadeId, missingSince = null) => {
      const id = await insertId(
        `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json, missing_since) VALUES ($1, $2, '{}', '{}', $3) RETURNING external_product_id AS id`,
        [sourceId, `${tag}-${shadeId}`, missingSince]
      );
      await client.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [shadeId, id]);
    };
    const oldRerelease = await shade(old, "Rerelease");
    const realRerelease = await shade(real, "Rerelease");
    await product(store, oldRerelease);
    await product(store, realRerelease);
    // The store dropped the old product and lists the polish anew: the old shade is a leftover.
    const oldDropped = await shade(old, "Relisted");
    const realRelisted = await shade(real, "Relisted");
    await product(store, oldDropped, "2026-12-01");
    await product(store, realRelisted);
    const oldElsewhere = await shade(old, "Elsewhere");
    const realElsewhere = await shade(real, "Elsewhere");
    await product(otherStore, oldElsewhere);
    const secondSpelling = await shade(oldTwo, "Second Spelling");
    const realSecond = await shade(real, "Second Spelling");

    const productId = await insertId(
      `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json) VALUES ($1, $2, '{}', '{}') RETURNING external_product_id AS id`,
      [store, `${tag}-cabana`]
    );
    await client.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [oldCabana, productId]);
    const skuId = await insertId(`INSERT INTO sku (brand_id, shade_id, product_name) VALUES ($1, $2, 'Cabana Club') RETURNING sku_id AS id`, [
      old,
      oldCabana,
    ]);
    await client.query(`INSERT INTO user_shade_barcode (user_id, gtin, shade_id) VALUES ($1, '00012345678905', $2)`, [mover, oldCabana]);
    await hold(mover, oldCabana, "owned", 1);
    await hold(both, oldCabana, "owned", 1);
    await hold(both, realCabana, "wishlist", 1);

    const options = { afterBrandId: Math.min(old, real, notASpelling, torn) - 1, limit: 10, adminUserId };
    const dry = await runSplitBrandBatch(db, { ...options, dryRun: true });
    assert.deepEqual(dry.merges.map((m) => [m.fromBrand, m.sourceShadeId, m.brand, m.targetShadeId]), [
      [`CG ${tag}`, oldCabana, `China Glaze ${tag}`, realCabana],
      [`CG ${tag}`, oldDropped, `China Glaze ${tag}`, realRelisted],
      [`CG Two ${tag}`, secondSpelling, `China Glaze ${tag}`, realSecond],
    ]);
    assert.deepEqual(
      dry.merges.map((m) => m.review.includes("no_brand_store_shade")),
      [true, false, true],
      "flagged when no store lists the shade that stays"
    );
    assert.equal(dry.scannedBrands, 4);
    assert.deepEqual(dry.skippedBrands.map((b) => [b.brandId, [...b.targets].sort()]), [
      [torn, [`CG ${tag}`, `China Glaze ${tag}`]],
      [homeless, []],
    ]);
    assert.deepEqual(dry.keptShades.map((s) => [s.shadeId, s.targetShadeId, s.reason, s.fromBrand]), [
      [oldRerelease, realRerelease, "listed_by_a_brand_store", `CG ${tag}`],
      [oldElsewhere, realElsewhere, "listed_by_a_brand_store", `CG ${tag}`],
    ]);
    assert.deepEqual(dry.unpairedShades.map((s) => [s.shadeId, s.twinShadeIds]), [
      [oldOnly, []],
      [oldTwice, [twiceA, twiceB]],
    ]);
    assert.deepEqual([dry.inventoryRowsMoved, dry.inventoryRowsCombined, dry.listingsMoved], [1, 1, 2]);
    assert.deepEqual(await holdings(mover), [{ shadeId: oldCabana, status: "owned", quantity: 1 }], "a dry run changes nothing");

    const run = await runSplitBrandBatch(db, { ...options, dryRun: false });
    const { changedShadeIds, affectedUserIds, ...report } = run;
    assert.deepEqual(report, (({ changedShadeIds: _c, affectedUserIds: _u, ...rest }) => ({ ...rest, dryRun: false }))(dry));
    assert.deepEqual(changedShadeIds, [oldCabana, realCabana, oldDropped, realRelisted, secondSpelling, realSecond].sort((a, b) => a - b));
    assert.deepEqual(affectedUserIds, [mover, both].sort((a, b) => a - b));

    assert.deepEqual(await holdings(mover), [{ shadeId: realCabana, status: "owned", quantity: 1 }]);
    assert.deepEqual(await holdings(both), [{ shadeId: realCabana, status: "owned", quantity: 1 }], "owned wins over the wish, one bottle");
    const moved = (
      await client.query(
        `SELECT (SELECT shade_id::int FROM shade_source_product WHERE external_product_id = $1) AS listing,
                (SELECT shade_id::int FROM sku WHERE sku_id = $2) AS sku,
                (SELECT brand_id::int FROM sku WHERE sku_id = $2) AS "skuBrand",
                (SELECT shade_id::int FROM user_shade_barcode WHERE user_id = $3) AS barcode`,
        [productId, skuId, mover]
      )
    ).rows[0];
    assert.deepEqual(moved, { listing: realCabana, sku: realCabana, skuBrand: real, barcode: realCabana });
    const statuses = (
      await client.query(
        `SELECT shade_id::int AS id, status, merged_into_shade_id::int AS "mergedInto" FROM shade WHERE shade_id = ANY($1::bigint[]) ORDER BY shade_id`,
        [[oldCabana, realCabana, oldOnly, oldTwice, retailerShade, tornShade, defaultNameShade]]
      )
    ).rows;
    assert.deepEqual(
      statuses.map((s) => [s.id, s.status, s.mergedInto]),
      [oldCabana, realCabana, oldOnly, oldTwice, retailerShade, tornShade, defaultNameShade].map((id) =>
        id === oldCabana ? [id, "excluded", realCabana] : [id, "active", null]
      )
    );
    const audit = await client.query(`SELECT note FROM admin_audit_event WHERE actor_user_id = $1 AND action = 'shade.catalog_merge'`, [adminUserId]);
    assert.deepEqual(audit.rows, Array.from({ length: 3 }, () => ({ note: "Split brand cleanup" })));

    const again = await runSplitBrandBatch(db, { ...options, dryRun: false });
    assert.equal(again.merged, 0, "idempotent");

    // Two brands that stay two: only the approved pair merges, into the shade a brand store lists.
    const lacquer = await brand("Loud Lacquer");
    const limited = await brand("LOUD Limited");
    const witchCopy = await shade(lacquer, "Witch Cat");
    const witch = await shade(limited, "🐈‍⬛ Witch Cat? 🐈‍⬛");
    const lyraCopy = await shade(lacquer, "Lyra");
    const lyra = await shade(limited, "Lyra");
    const shop = await source("Shop", {});
    const retailer = await source("Beyond", { kind: "retailer" });
    for (const id of [witch, lyra]) await product(shop, id);
    for (const id of [witchCopy, lyraCopy]) await product(retailer, id);
    await client.query(`UPDATE shade SET detected_hex = CASE WHEN shade_id = $1 THEN '#ff0000' ELSE '#0000ff' END WHERE shade_id IN ($1, $2)`, [witchCopy, witch]);
    await hold(mover, witchCopy, "owned", 1);
    const pairOptions = { ...options, approvedPairs: [[witch, witchCopy], [lyra, lacquer + 1e9]] };
    const pairDry = await runSplitBrandBatch(db, { ...pairOptions, dryRun: true });
    assert.deepEqual(
      pairDry.merges.map((m) => [m.fromBrand, m.sourceName, m.sourceShadeId, m.targetShadeId, m.review.includes("color_approved"), m.review.includes("names_differ")]),
      [[`Loud Lacquer ${tag}`, "Witch Cat", witchCopy, witch, true, true]]
    );
    assert.deepEqual(pairDry.unmatchedPairs.map((p) => p.reason), ["not_active"]);
    assert.equal((await holdings(mover)).some((row) => row.shadeId === witchCopy), true, "a dry run changes nothing");
    const pairRun = await runSplitBrandBatch(db, { ...pairOptions, dryRun: false });
    assert.deepEqual([pairRun.merged, pairRun.listingsMoved, pairRun.nextAfterBrandId], [1, 1, null]);
    assert.equal((await holdings(mover)).some((row) => row.shadeId === witch && row.status === "owned"), true);
    const left = await client.query(`SELECT shade_id::int AS id, status FROM shade WHERE shade_id = ANY($1::bigint[]) ORDER BY shade_id`, [[witchCopy, witch, lyraCopy, lyra]]);
    assert.deepEqual(left.rows.map((row) => row.status), ["excluded", "active", "active", "active"]);
    assert.equal((await runSplitBrandBatch(db, { ...pairOptions, dryRun: false })).merged, 0, "a second run finds nothing");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});
