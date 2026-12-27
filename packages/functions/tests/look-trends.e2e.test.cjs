/**
 * GET /api/looks/trends (#999) against a live local host and its Postgres: a brand of its own with
 * older and new polishes, one person who owns the brand and one who does not.
 *
 * Skips when the host or Postgres (PG* / DATABASE_URL, missing values filled from
 * local.settings.json) cannot be reached, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job).
 *
 * Run: node --test tests/look-trends.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const COLORS = ["#1E4D3A", "#F4C2C2", "#1F3A93", "#B11226"];

let db = null;
let unavailable = null;
let brandId = null;
const people = [];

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

async function trends(userId) {
  const response = await fetch(`${BASE}/looks/trends`, {
    headers: userId ? { Authorization: `Bearer dev:${userId}` } : {},
    signal: AbortSignal.timeout(30_000),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

async function person(label) {
  const externalId = `e2e-trends-${RUN_ID}-${label}`;
  const created = await db.query(`INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`, [externalId]);
  const id = Number(created.rows[0].id);
  people.push(id);
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [id, externalId]);
  return id;
}

/** `count` shades of the test brand, `daysOld` days old, their colors taking turns. Returns their ids. */
async function shades(label, count, daysOld, { hexColumn = "vendor_hex", status = "active", createdBy = null } = {}) {
  const result = await db.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, finishes, status, created_by_user_id, ${hexColumn}, created_at)
     SELECT $1, $2 || n, ARRAY['creme'], $3, $4, ($5::text[])[1 + n % 4], now() - make_interval(days => $6::int)
     FROM generate_series(1, $7::int) n
     RETURNING shade_id::text AS id`,
    [brandId, `${label} ${RUN_ID} `, status, createdBy, COLORS, daysOld, count]
  );
  return result.rows.map((row) => row.id);
}
const own = (userId, shadeId, status = "owned") =>
  db.query(`INSERT INTO user_inventory_item (user_id, shade_id, status) VALUES ($1, $2, $3)`, [userId, shadeId, status]);

before(async () => {
  try {
    const { Client } = require("pg");
    const client = new Client(pgConfig());
    await client.connect();
    db = client;
  } catch (error) {
    unavailable = `Postgres is not reachable (${error.message})`;
    return;
  }
  const host = await trends(null).catch((error) => ({ status: 0, error }));
  if (host.status !== 401) unavailable = `GET ${BASE}/looks/trends without a token answered ${host.status || host.error}, not 401`;
});

after(async () => {
  if (!db) return;
  await db.query(`DELETE FROM user_inventory_item WHERE user_id = ANY($1::bigint[])`, [people]);
  if (brandId) {
    await db.query(`DELETE FROM shade WHERE brand_id = $1`, [brandId]);
    await db.query(`DELETE FROM brand WHERE brand_id = $1`, [brandId]);
  }
  for (const table of ["user_external_identities", "app_user"]) {
    await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1::bigint[])`, [people]);
  }
  await db.end();
});

test("a brand's new polishes are news to who owns the brand, counted without anyone's private ones", async (t) => {
  if (unavailable) {
    if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
    return t.skip(unavailable);
  }
  const owner = await person("owner");
  const other = await person("other");
  const nothing = await trends(owner);
  assert.equal(nothing.status, 200, "nothing new is an empty list, not an error");
  assert.ok(!nothing.json.sets.some((set) => set.id === "your-brands"));

  brandId = (await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id::text AS id`, [`__TEST__TRENDS__${RUN_ID}`])).rows[0].id;
  const [older] = await shades("Older", 40, 200);
  const fresh = await shades("New", 14, 5);
  // None of these count: guessed colors, a private submission, an excluded shade.
  await shades("Guessed", 3, 5, { hexColumn: "name_hex" });
  await shades("Private", 3, 5, { status: "user_submitted", createdBy: other });
  await shades("Excluded", 3, 5, { status: "excluded" });
  await own(owner, older);
  await own(owner, fresh[0]);
  // A wish is not a brand someone owns.
  await own(other, older, "wishlist");

  const mine = (await trends(owner)).json.sets.find((set) => set.id === "your-brands");
  assert.equal(mine.whyNow, "The main colors of 13 new polishes from a brand you own, seen in the last 60 days.");
  assert.deepEqual(mine.stops.map((s) => s.name).sort(), ["dark blue", "dark green", "pale pink", "red"]);
  assert.ok(mine.looks.length >= 2);
  assert.ok(!(await trends(other)).json.sets.some((set) => set.id === "your-brands"), "someone else's brands are not theirs");

  // A listing that is mostly new is being imported, which is no news.
  await shades("Import", 60, 1);
  assert.ok(!(await trends(owner)).json.sets.some((set) => set.id === "your-brands"));
});
