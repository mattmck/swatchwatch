/**
 * The collection-named shade repair (lib/collection-names.ts, #552) against a real Postgres: a dry
 * run and a real one on throwaway rows, inside one transaction that is rolled back at the end.
 *
 * Needs a migrated Postgres (DATABASE_URL, else PG*, else local.settings.json). Skips when it
 * cannot be reached, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job).
 *
 * Run: node --test tests/collection-names.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { runCollectionNameBatch } = require("../dist/lib/collection-names");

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

test("splits a collection-named shade into its polishes and leaves used ones alone", async (t) => {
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
    const brandName = `Zzsplit ${tag}`;
    const adminUserId = await insertId(client, `INSERT INTO app_user (handle, role) VALUES ($1, 'admin') RETURNING user_id AS id`, [tag]);
    const brandId = await insertId(client, `INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [brandName]);
    const source = (kind) =>
      insertId(client, `INSERT INTO data_source (name, source_type, enabled, metadata) VALUES ($1, 'api', false, $2::jsonb) RETURNING data_source_id AS id`, [
        `${kind} ${tag}`, JSON.stringify({ kind }),
      ]);
    const retailer = await source("retailer");
    const brandStore = await source("brand");
    const shade = (name, extra = {}) =>
      insertId(client, `INSERT INTO shade (brand_id, shade_name_canonical, status, catalog_authority, finishes_source) VALUES ($1, $2, 'active', $3, $4) RETURNING shade_id AS id`, [
        brandId, name, extra.authority ?? "retailer", extra.finishesSource ?? "rule",
      ]);
    const listing = async (shadeId, name, code, end, dataSourceId = retailer) => {
      const id = await insertId(client, `INSERT INTO external_product (data_source_id, external_id, raw_json, normalized_json) VALUES ($1, $2, $3::jsonb, $4::jsonb) RETURNING external_product_id AS id`, [
        dataSourceId, `${tag}-${code}`, JSON.stringify({ vendor: brandName }),
        JSON.stringify({ brand: brandName, listingTitle: `${brandName} Nail Lacquer - ${name} 0.5 oz - #${code}${end}` }),
      ]);
      await client.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [shadeId, id]);
      return id;
    };
    const statusOf = async (id) => (await one(client, `SELECT status FROM shade WHERE shade_id = $1`, [id])).status;

    const icons = await shade("Icons Spring 2026");
    const energy = await listing(icons, "Big Apple Energy", "NLS072", " - Icons Spring 2026");
    const queens = await listing(icons, "Queens Rule", "NLS066", " - Icons Spring 2026");
    const skuId = await insertId(client, `INSERT INTO sku (brand_id, shade_id) VALUES ($1, $2) RETURNING sku_id AS id`, [brandId, icons]);
    const gtin = String(Date.now()).padStart(13, "9").slice(-13);
    await client.query(`INSERT INTO barcode (sku_id, gtin, source, external_product_id) VALUES ($1, $2, 'ingestion', $3)`, [skuId, gtin, queens]);
    // Another product of the same name: its own shade, never both codes on one (#911).
    const queensShine = await listing(icons, "Queens Rule", "ISLS066", " - Icons Spring 2026");
    const queensStore = await shade("Queens Rule", { authority: "brand_store" });
    // Held, admin-edited, listed by the brand store, or simply well named: never split.
    const held = await shade("Icons Fall 2026");
    await listing(held, "Pompeii Pink", "NLS067", " - Icons Fall 2026");
    await client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [adminUserId, held]);
    const edited = await shade("Icons Winter 2026", { finishesSource: "admin" });
    await listing(edited, "Sunny Bunny", "NLS069", " - Icons Winter 2026");
    const store = await shade("Icons Summer 2026");
    await listing(store, "Mod About Me", "NLS064", " - Icons Summer 2026", brandStore);
    const fine = await shade("Shrimp Cocktail");
    await listing(fine, "Shrimp Cocktail", "NLS068", "");

    const options = { afterShadeId: icons - 1, limit: 50, adminUserId };
    const dry = await runCollectionNameBatch(db, { ...options, dryRun: true });
    assert.equal(await statusOf(icons), "active", "a dry run changes nothing");
    assert.equal((await client.query(`SELECT 1 FROM shade WHERE brand_id = $1`, [brandId])).rowCount, 6);

    const run = await runCollectionNameBatch(db, { ...options, dryRun: false });
    const facts = (report) => report.splits.map(({ shadeId, name, shades }) => ({
      shadeId, name, shades: shades.map(({ name: to, externalProductIds, sameNameShadeIds }) => ({ to, externalProductIds, sameNameShadeIds })),
    }));
    assert.deepEqual(facts(run), [{
      shadeId: icons, name: "Icons Spring 2026",
      shades: [
        { to: "Big Apple Energy", externalProductIds: [energy], sameNameShadeIds: [] },
        { to: "Queens Rule", externalProductIds: [queens], sameNameShadeIds: [queensStore] },
        { to: "Queens Rule", externalProductIds: [queensShine], sameNameShadeIds: [queensStore] },
      ],
    }]);
    assert.deepEqual(facts(dry), facts(run), "the dry run reports what the run does");
    assert.deepEqual([run.split, run.shadesCreated, run.listingsMoved, run.barcodesMoved], [1, 3, 3, 1]);
    assert.deepEqual(run.skipped.map(({ shadeId, reasons }) => [shadeId, reasons]), [
      [held, ["user_inventory_item"]],
      [edited, ["admin edit"]],
      [store, ["brand_store_listing"]],
    ]);

    const [energyShade, queensShade, shineShade] = run.splits[0].shades.map((created) => created.shadeId);
    const created = await one(client, `SELECT shade_name_canonical AS name, status, catalog_authority AS authority FROM shade WHERE shade_id = $1`, [queensShade]);
    assert.deepEqual(created, { name: "Queens Rule", status: "active", authority: "retailer" });
    const linked = async (id) => (await client.query(`SELECT external_product_id::int AS id FROM shade_source_product WHERE shade_id = $1`, [id])).rows.map((r) => r.id);
    assert.deepEqual([await linked(energyShade), await linked(queensShade), await linked(icons)], [[energy], [queens], []]);
    const aliases = (await client.query(`SELECT alias FROM shade_alias WHERE shade_id = $1`, [queensShade])).rows.map((r) => r.alias);
    assert.ok(aliases.includes("NLS066"));
    const owner = await one(client, `SELECT s.shade_id::int AS id FROM barcode b JOIN sku s USING (sku_id) WHERE b.gtin = $1`, [gtin]);
    assert.equal(owner.id, queensShade, "a barcode follows its product");
    assert.equal(await statusOf(icons), "excluded");
    for (const untouched of [held, edited, store, fine, queensStore]) assert.equal(await statusOf(untouched), "active");
    assert.deepEqual(run.changedShadeIds, [icons, energyShade, queensShade, shineShade]);
    const audit = await one(client, `SELECT changes FROM admin_audit_event WHERE actor_user_id = $1 AND action = 'shade.catalog_correct'`, [adminUserId]);
    assert.deepEqual(audit.changes.splitInto.map((entry) => entry.shadeId), [energyShade, queensShade, shineShade]);

    const again = await runCollectionNameBatch(db, { ...options, dryRun: false });
    assert.equal(again.split, 0, "idempotent");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
});
