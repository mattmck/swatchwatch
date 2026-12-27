/**
 * The Gap Map square in SQL (lib/gap-square.ts) equals the shared `classifyHexToGapCell()`, against a
 * real Postgres. Read-only. Connection and skip rules as in name-duplicates.e2e.test.cjs.
 *
 * Run: node --test tests/gap-square.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { classifyHexToGapCell, gapCellKey } = require("swatchwatch-shared");
const { GAP_SQUARE_SQL } = require("../dist/lib/gap-square");

async function connect(t) {
  const skipOrFail = (reason) => {
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
    t.skip(reason);
  };
  let values = {};
  try {
    values = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    values = {};
  }
  const pick = (key) => process.env[key] || values[key] || undefined;
  const { Client } = require("pg");
  const client = new Client(
    process.env.DATABASE_URL
      ? { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 }
      : {
          host: pick("PGHOST"),
          port: pick("PGPORT") ? Number(pick("PGPORT")) : undefined,
          database: pick("PGDATABASE"),
          user: pick("PGUSER"),
          password: pick("PGPASSWORD"),
          connectionTimeoutMillis: 5000,
        }
  );
  try {
    await client.connect();
    return client;
  } catch (error) {
    skipOrFail(`Postgres is not reachable (${error.message})`);
    return null;
  }
}

test("?gap= puts every color on the square the map puts it on", async (t) => {
  const client = await connect(t);
  if (!client) return;
  try {
    const hexes = [];
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      hexes.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`);
    }
    const { rows } = await client.query(
      `SELECT hex, ${GAP_SQUARE_SQL} AS square
       FROM (SELECT hex, lab[1] AS oklab_l, lab[2] AS oklab_a, lab[3] AS oklab_b
             FROM (SELECT hex, hex_to_oklab(hex) AS lab FROM unnest($1::text[]) AS hex) x) s`,
      [hexes]
    );
    assert.equal(rows.length, hexes.length);
    assert.ok(new Set(rows.map((row) => row.square)).size > 35, "the sample reaches nearly every square");
    assert.deepEqual(rows.filter((row) => row.square !== gapCellKey(classifyHexToGapCell(row.hex))), []);

    const none = await client.query(
      `SELECT ${GAP_SQUARE_SQL} AS square FROM (SELECT NULL::float8 AS oklab_l, NULL::float8 AS oklab_a, NULL::float8 AS oklab_b) s`
    );
    assert.equal(none.rows[0].square, null, "a polish without a color is on no square");
  } finally {
    await client.end();
  }
});
