/**
 * A pg_dump of the database can be restored (the Azure Backup vault keeps Postgres as such a dump).
 * pg_restore runs with an empty search_path, so anything a generated column, constraint or index calls
 * has to work without one: a function that calls another by bare name loses every row of its table.
 *
 * Needs a migrated Postgres, found like tests/other-size.e2e.test.cjs does. Everything happens in one
 * transaction that is rolled back. Skips when the database cannot be reached, unless
 * E2E_REQUIRE_HOST=true.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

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

test("a shade row loads with the empty search_path of pg_restore", async (t) => {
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
    const brand = await client.query(`INSERT INTO public.brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [
      `Restore ${process.pid}-${Date.now()}`,
    ]);
    const insert = (name, finishes) =>
      client.query(
        `INSERT INTO public.shade (brand_id, shade_name_canonical, status, vendor_hex, detected_hex, finishes)
         VALUES ($1, $2, 'active', '#C8102E', '#C41230', $3::text[])
         RETURNING color_family AS family, name_key AS key, hex_agreement IS NOT NULL AS compared`,
        [brand.rows[0].id, name, finishes]
      );
    await client.query(`SELECT set_config('search_path', '', true)`);
    assert.deepEqual((await insert("Big Apple Red", ["creme"])).rows, [{ family: "red", key: "bigapplered", compared: true }]);
    assert.deepEqual((await insert("Night Shift", ["Multichrome"])).rows, [{ family: "multichrome", key: "nightshift", compared: true }]);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});
