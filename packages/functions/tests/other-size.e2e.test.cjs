/**
 * Minis of a polish the store also sells in the regular size (lib/other-size.ts) against a real
 * Postgres: which listing describes the shade, how a mini finds its polish, and the same-name job
 * (lib/name-duplicates.ts) merging the minis stored before the size was read.
 *
 * Needs a migrated Postgres, found like tests/name-duplicates.e2e.test.cjs does. Everything happens
 * in one transaction that is rolled back. Skips when the database cannot be reached, unless
 * E2E_REQUIRE_HOST=true.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { runNameDuplicateBatch } = require("../dist/lib/name-duplicates");
const { findExistingShadeForRecord } = require("../dist/lib/ingestion-repo");
const { isSecondarySizeListing } = require("../dist/lib/other-size");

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

test("a mini links to its polish, and the same-name job merges the ones stored apart", async (t) => {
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
    const tag = `mini-${process.pid}-${Date.now()}`;
    const user = (handle, role) =>
      insertId(client, `INSERT INTO app_user (handle, role) VALUES ($1, $2) RETURNING user_id AS id`, [`${tag}-${handle}`, role]);
    const adminUserId = await user("admin", "admin");
    const holder = await user("holder", "user");
    const brandId = await insertId(client, `INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [`Orly ${tag}`]);
    // The app registers it on first use, so a fresh database may not have it.
    const orly = await insertId(
      client,
      `INSERT INTO data_source (name, source_type) VALUES ('OrlyShopify', 'api')
       ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING data_source_id AS id`,
      []
    );
    const shade = (name, extra = {}) =>
      insertId(
        client,
        `INSERT INTO shade (brand_id, shade_name_canonical, status, catalog_authority, product_category, detected_hex)
         VALUES ($1, $2, 'active', $3, $4, $5) RETURNING shade_id AS id`,
        [brandId, name, extra.authority ?? "brand_store", extra.category ?? "color", extra.hex ?? null]
      );
    const listing = async (shadeId, title, normalized = {}) => {
      const id = await insertId(
        client,
        `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json)
         VALUES ($1, $2, $3::jsonb, $4::jsonb) RETURNING external_product_id AS id`,
        [orly, `${tag} ${title}`, JSON.stringify({ title }), JSON.stringify(normalized)]
      );
      await client.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [shadeId, id]);
      return `${tag} ${title}`;
    };

    // As an import before this change stored them.
    const sapphire = await shade("You’re On Sapphire", { hex: "#06195C" });
    const sapphirePage = await listing(sapphire, "You’re On Sapphire");
    const sapphireMini = await shade("You're On Sapphire Breathable 11mL", { hex: "#2A3F9E" });
    await listing(sapphireMini, "You're On Sapphire Breathable 11mL");
    await client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [holder, sapphireMini]);
    const both = await user("both", "user");
    await client.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, notes)
       VALUES ($1, $2, 1, 'owned', 'mini'), ($1, $3, 2, 'owned', 'regular')`,
      [both, sapphireMini, sapphire]
    );
    const wished = await user("wished", "user");
    await client.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'wishlist'), ($1, $3, 1, 'owned')`,
      [wished, sapphireMini, sapphire]
    );
    const miniSku = await insertId(client, `INSERT INTO sku (brand_id, shade_id) VALUES ($1, $2) RETURNING sku_id AS id`, [brandId, sapphireMini]);
    const topper = await shade("Star Fire", { category: "topper" });
    await listing(topper, "Star Fire");
    const topperMini = await shade("Star Fire 11ml", { hex: "#FFFFFF" });
    await listing(topperMini, "Star Fire 11ml");
    // The store sells only the mini; a retailer has the regular bottle, and a user owns it.
    const campMini = await shade("Happy Camper 11mL");
    await listing(campMini, "Happy Camper 11mL");
    const camp = await shade("Happy Camper", { authority: "retailer" });
    await client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [holder, camp]);
    const onlyMini = await shade("Dynamism 11mL");
    await listing(onlyMini, "Dynamism 11mL");

    const run = (dryRun) => runNameDuplicateBatch(savepointDb(client), { afterBrandId: brandId - 1, limit: 1, dryRun, adminUserId });
    const planned = (report) => report.merges.map((merge) => [merge.sourceShadeId, merge.targetShadeId, merge.review.includes("other_size")]);
    const expected = [
      [sapphireMini, sapphire, true],
      [topperMini, topper, true],
      [campMini, camp, true],
    ];
    const dry = await run(true);
    assert.deepEqual(planned(dry), expected);
    assert.deepEqual([dry.keptShades, dry.skippedGroups], [[], []]);
    const applied = await run(false);
    assert.deepEqual(planned(applied), expected);
    assert.equal(applied.inventoryRowsMoved, 1);
    // One user keeps one row per polish: two owned bottles add up, a wish for the mini adds none.
    const rows = await client.query(
      `SELECT user_id::int AS "userId", quantity::int, status, notes FROM user_inventory_item WHERE shade_id = $1 ORDER BY user_id`,
      [sapphire]
    );
    assert.deepEqual(rows.rows, [
      { userId: holder, quantity: 1, status: "owned", notes: null },
      { userId: both, quantity: 3, status: "owned", notes: "regular\n\nmini" },
      { userId: wished, quantity: 1, status: "owned", notes: null },
    ]);
    assert.equal(applied.inventoryRowsCombined, 2);
    assert.equal(Number((await one(client, `SELECT shade_id AS id FROM sku WHERE sku_id = $1`, [miniSku])).id), sapphire, "its barcodes move along");
    assert.equal((await one(client, `SELECT count(*)::int AS n FROM shade_source_product WHERE shade_id = $1`, [sapphire])).n, 2);
    const kept = await one(client, `SELECT shade_name_canonical AS name, detected_hex AS hex FROM shade WHERE shade_id = $1`, [sapphire]);
    assert.deepEqual([kept.name, kept.hex], ["You’re On Sapphire", "#06195C"]);
    const alias = await client.query(`SELECT 1 FROM shade_alias WHERE shade_id = $1 AND alias = 'You''re On Sapphire Breathable 11mL'`, [sapphire]);
    assert.equal(alias.rows.length, 1, "a search for the mini still finds the polish");
    assert.equal((await run(false)).merged, 0, "a second run has nothing to do");

    // The next import: the mini carries its size, and the regular bottle describes the shade.
    const miniId = `${tag} You're On Sapphire Breathable 11mL`;
    const secondary = (shadeId, externalId) => isSecondarySizeListing(client, { shadeId, dataSourceId: orly, externalId });
    await client.query(`UPDATE external_product SET normalized_json = '{"otherSize": "11mL"}' WHERE data_source_id = $1 AND external_id = $2`, [orly, miniId]);
    assert.equal(await secondary(sapphire, miniId), true);
    assert.equal(await secondary(onlyMini, `${tag} Dynamism 11mL`), false);
    const lookup = (externalId, otherSize) =>
      findExistingShadeForRecord(client, {
        kind: "brand", dataSourceId: orly, externalId, brandId, name: "You're On Sapphire",
        finish: null, collection: null, finishes: [], rawTitle: "You're On Sapphire Breathable 11mL", otherSize,
      });
    assert.deepEqual(await lookup(`${tag} brand new mini`, true), { outcome: "found", shadeId: sapphire, via: "identity" });
    assert.equal((await lookup(`${tag} another product`, false)).outcome, "ambiguous");
    // The regular bottle left the store: the mini speaks for the polish now.
    await client.query(`UPDATE external_product SET missing_since = now() WHERE data_source_id = $1 AND external_id = $2`, [orly, sapphirePage]);
    assert.equal(await secondary(sapphire, miniId), false);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});
