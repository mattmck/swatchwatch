/**
 * Migration 20261227021700000 (cream into creme) against a real Postgres, on rows it finds on a
 * database that has both finishes. Everything happens in one transaction that is rolled back; it
 * skips without a database unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/cream-creme-migration.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const UP = fs
  .readFileSync(path.join(__dirname, "../migrations/20261227021700000_merge-cream-into-creme.sql"), "utf8")
  .split("-- Down Migration")[0]
  .replace(/^(?:BEGIN|COMMIT);$/gm, "");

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

test("cream becomes creme everywhere, without doubles, and is no finish any more", async (t) => {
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
    const tag = `cream-${process.pid}-${Date.now()}`;
    await client.query(`INSERT INTO finish_type (name, display_name) VALUES ('cream', 'Cream') ON CONFLICT (name) DO NOTHING`);
    await client.query(`INSERT INTO finish_normalization (source_value, normalized_finish_name) VALUES ($1, 'cream')`, [tag]);
    const brandId = (await client.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [tag])).rows[0].id;
    const shade = (name, { finish = null, finishes = [], detected = null, source = "rule" }) =>
      client.query(
        `INSERT INTO shade (brand_id, shade_name_canonical, finish, finishes, detected_finishes, finishes_source, updated_at)
         VALUES ($1, $2, $3, $4::text[], $5::text[], $6, '2026-01-01')`,
        [brandId, name, finish, finishes, detected, source]
      );
    await shade("alone", { finishes: ["cream"], detected: ["cream", "shimmer"] });
    await shade("both", { finishes: ["matte", "cream", "creme"], detected: ["creme", "cream"] });
    await shade("legacy", { finish: "cream" });
    await shade("emptied by an admin", { finish: "cream", source: "admin" });
    await shade("untouched", { finishes: ["crelly", "jelly"], detected: ["creme"] });

    const read = async () =>
      Object.fromEntries(
        (
          await client.query(
            `SELECT shade_name_canonical AS name, finish, finishes, detected_finishes AS detected, updated_at > '2026-01-01' AS changed
             FROM shade WHERE brand_id = $1`,
            [brandId]
          )
        ).rows.map(({ name, ...row }) => [name, row])
      );
    const expected = {
      alone: { finish: null, finishes: ["creme"], detected: ["creme", "shimmer"], changed: true },
      both: { finish: null, finishes: ["matte", "creme"], detected: ["creme"], changed: true },
      legacy: { finish: "cream", finishes: ["creme"], detected: null, changed: true },
      "emptied by an admin": { finish: "cream", finishes: [], detected: null, changed: false },
      untouched: { finish: null, finishes: ["crelly", "jelly"], detected: ["creme"], changed: false },
    };
    await client.query(UP);
    assert.deepEqual(await read(), expected);
    assert.equal((await client.query(`SELECT 1 FROM finish_type WHERE name = 'cream'`)).rowCount, 0);
    const aliases = await client.query(
      `SELECT source_value AS source, normalized_finish_name AS finish FROM finish_normalization WHERE source_value IN ('cream', $1) ORDER BY 1`,
      [tag]
    );
    assert.deepEqual(aliases.rows.map((row) => row.finish), ["creme", "creme"]);

    await client.query(UP);
    assert.deepEqual(await read(), expected, "a second run changes nothing");
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});
