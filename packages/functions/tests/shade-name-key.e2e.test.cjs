/**
 * shadeNameKey() (packages/shared) and Postgres shade_name_key() must give the same key for every
 * name (#552): ingestion compares the generated column `shade.name_key` with keys computed on
 * either side.
 *
 * Needs a migrated Postgres, read from DATABASE_URL, else PG* from the environment, else
 * local.settings.json (the database of the local Functions host). Read-only: one SELECT over
 * unnest(), no rows written. Skips when the database cannot be reached, unless
 * E2E_REQUIRE_HOST=true (CI's "API E2E" job), where that fails instead.
 *
 * Run: node --test tests/shade-name-key.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { SHADE_NAME_KEY_EXAMPLES, shadeNameKey } = require("swatchwatch-shared");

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

/**
 * Every code point of the blocks names are written in (long-stable Unicode ranges, so a newer
 * Unicode version in Node or Postgres cannot change the answer): Latin, combining marks, Greek,
 * Cyrillic, punctuation, super/subscripts, letterlike symbols, number forms, enclosed
 * alphanumerics, CJK punctuation, Latin ligatures and full-width forms.
 */
const SWEEP_RANGES = [
  [0x0020, 0x024f],
  [0x0300, 0x036f],
  [0x0370, 0x03ff],
  [0x0400, 0x04ff],
  [0x2000, 0x206f],
  [0x2070, 0x209f],
  [0x2100, 0x214f],
  [0x2150, 0x218f],
  [0x2460, 0x24ff],
  [0x3000, 0x303f],
  [0xfb00, 0xfb06],
  [0xff00, 0xffef],
];

function sweepNames() {
  const names = [];
  for (const [from, to] of SWEEP_RANGES) {
    for (let cp = from; cp <= to; cp += 1) {
      const ch = String.fromCodePoint(cp);
      // Alone (the no-letter fallback), inside a name, and doubled around a space.
      names.push(ch, `A${ch}b 1`, `${ch} ${ch}`);
    }
  }
  return names;
}

test("Postgres shade_name_key() equals shadeNameKey() for the examples and a code point sweep", async (t) => {
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch (error) {
    skipOrFail(t, `the pg module is not available (${error.message})`);
    return;
  }
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    skipOrFail(t, `cannot reach Postgres (${error.message}); set DATABASE_URL or PG*`);
    return;
  }
  try {
    const names = [...SHADE_NAME_KEY_EXAMPLES.map(([name]) => name), ...sweepNames()];
    const { rows } = await db.query(
      "SELECT n.ord::int AS ord, shade_name_key(n.name) AS key FROM unnest($1::text[]) WITH ORDINALITY AS n(name, ord) ORDER BY n.ord",
      [names]
    );
    assert.equal(rows.length, names.length);

    // The examples carry their expected key, so both sides are checked against the table too.
    SHADE_NAME_KEY_EXAMPLES.forEach(([name, key], index) => {
      assert.equal(rows[index].key, key, `SQL key of ${JSON.stringify(name)}`);
      assert.equal(shadeNameKey(name), key, `TypeScript key of ${JSON.stringify(name)}`);
    });

    const mismatches = [];
    rows.forEach((row, index) => {
      const expected = shadeNameKey(names[index]);
      if (row.key !== expected) {
        mismatches.push({
          name: names[index],
          codePoints: [...names[index]].map((ch) => ch.codePointAt(0).toString(16)),
          sql: row.key,
          typescript: expected,
        });
      }
    });
    assert.deepEqual(mismatches.slice(0, 10), [], `${mismatches.length} names differ`);

    // The generated column is the function applied to the stored name.
    const stored = await db.query(
      "SELECT count(*)::int AS n FROM shade WHERE name_key IS DISTINCT FROM shade_name_key(shade_name_canonical)"
    );
    assert.equal(stored.rows[0].n, 0);
  } finally {
    await db.end().catch(() => {});
  }
});
