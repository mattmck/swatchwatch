/**
 * The SQL of `lib/detected-finishes.ts` against a real Postgres, in a transaction that is rolled
 * back; it skips without a database unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/detected-finishes.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DETECTED_FINISHES_SQL, FINISH_SORT_SQL, finishFilterSql } = require("../dist/lib/detected-finishes");

function skipOrFail(t, reason) {
  if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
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

test("a photo's finishes stand in only for a shade with none of its own", async (t) => {
  const { Client } = require("pg");
  const client = new Client(pgConfig());
  try {
    await client.connect();
  } catch (error) {
    return skipOrFail(t, `Postgres is not reachable (${error.message})`);
  }
  try {
    await client.query("BEGIN");
    const tag = `detected-${process.pid}-${Date.now()}`;
    const brand = await client.query("INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id", [tag]);
    const rows = [
      // name, finish, finishes, detected_finishes, finishes_source, shown, found by "shimmer"
      ["none", null, [], ["shimmer", "glitter"], "rule", ["shimmer", "glitter"], true],
      ["blank finish", " ", [], ["shimmer"], "rule", ["shimmer"], true],
      ["other guess", null, [], ["creme"], "rule", ["creme"], false],
      ["own finish", null, ["creme"], ["shimmer"], "rule", null, false],
      ["old single finish", "creme", [], ["shimmer"], "rule", null, false],
      ["an admin said none", null, [], ["shimmer"], "admin", null, false],
      ["no guess", null, [], [], "rule", null, false],
      ["never looked at", null, [], null, "rule", null, false],
      ["states it itself", null, ["shimmer"], null, "rule", null, true],
    ];
    for (const [name, finish, finishes, detected, source] of rows) {
      await client.query(
        `INSERT INTO shade (brand_id, shade_name_canonical, finish, finishes, detected_finishes, finishes_source)
         VALUES ($1, $2, $3, $4::text[], $5::text[], $6)`,
        [brand.rows[0].id, name, finish, finishes, detected, source]
      );
    }
    const result = await client.query(
      `SELECT s.shade_name_canonical AS name, ${DETECTED_FINISHES_SQL} AS shown,
              COALESCE(${finishFilterSql("$2", "$3")}, false) AS found, ${FINISH_SORT_SQL} AS "sortsAs"
       FROM shade s WHERE s.brand_id = $1`,
      [brand.rows[0].id, ["shimmer"], ["shimmer"]]
    );
    const byName = new Map(result.rows.map((row) => [row.name, row]));
    for (const [name, finish, finishes, , , shown, found] of rows) {
      const sortsAs = (shown ?? finishes)[0] ?? finish ?? "";
      const row = byName.get(name);
      assert.deepEqual({ shown: row.shown, found: row.found, sortsAs: row.sortsAs }, { shown, found, sortsAs }, name);
    }
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});
