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
const brands = [];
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
async function shades(label, count, daysOld, { hexColumn = "vendor_hex", status = "active", createdBy = null, colors = COLORS, finish = "creme" } = {}) {
  const result = await db.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, finishes, status, created_by_user_id, ${hexColumn}, created_at)
     SELECT $1, $2 || n, CASE WHEN $8::text IS NULL THEN '{}'::text[] ELSE ARRAY[$8::text] END, $3, $4, ($5::text[])[1 + n % cardinality($5::text[])], now() - make_interval(days => $6::int)
     FROM generate_series(1, $7::int) n
     RETURNING shade_id::text AS id`,
    [brandId, `${label} ${RUN_ID} `, status, createdBy, colors, daysOld, count, finish]
  );
  return result.rows.map((row) => row.id);
}

/** A brand of its own; `shades` go to the last one. */
async function newBrand(label) {
  const created = await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id::text AS id`, [`__TEST__TRENDS__${RUN_ID}_${label}`]);
  brandId = created.rows[0].id;
  brands.push(brandId);
}

function ready(t) {
  if (!unavailable) return true;
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
  t.skip(unavailable);
  return false;
}

const own = (userId, shadeId, status = "owned") =>
  db.query(`INSERT INTO user_inventory_item (user_id, shade_id, status) VALUES ($1, $2, $3)`, [userId, shadeId, status]);

const fromBrands = (set) => set.title === "New from your brands";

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
  await db.query(`DELETE FROM shade WHERE brand_id = ANY($1::bigint[])`, [brands]);
  await db.query(`DELETE FROM brand WHERE brand_id = ANY($1::bigint[])`, [brands]);
  for (const table of ["user_external_identities", "app_user"]) {
    await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1::bigint[])`, [people]);
  }
  await db.end();
});

test("a brand's new polishes are news to who owns the brand, counted without anyone's private ones", async (t) => {
  if (!ready(t)) return;
  const owner = await person("owner");
  const other = await person("other");
  const nothing = await trends(owner);
  assert.equal(nothing.status, 200, "nothing new is an empty list, not an error");
  assert.ok(!nothing.json.sets.some(fromBrands));

  await newBrand("news");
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

  const mine = (await trends(owner)).json.sets.find(fromBrands);
  assert.equal(mine.whyNow, "The main colors of 13 new polishes from a brand you own, seen in the last 60 days.");
  assert.deepEqual(mine.stops.map((s) => s.name).sort(), ["dark blue", "dark green", "pale pink", "red"]);
  assert.ok(mine.looks.length >= 2);
  assert.ok(!(await trends(other)).json.sets.some(fromBrands), "someone else's brands are not theirs");

  // A listing that is mostly new is being imported, which is no news.
  await shades("Import", 60, 1);
  assert.ok(!(await trends(owner)).json.sets.some(fromBrands));
});

test("the caller's brands are counted, whether or not their polishes have a finish", async (t) => {
  if (!ready(t)) return;
  const owner = await person("two-brands");
  for (const label of ["first", "second"]) {
    await newBrand(label);
    const [older] = await shades("Older", 20, 200, { finish: null });
    await shades("New", 8, 5, { finish: null });
    await own(owner, older);
  }
  const mine = (await trends(owner)).json.sets.find(fromBrands);
  assert.equal(mine.whyNow, "The main colors of 16 new polishes from 2 brands you own, seen in the last 60 days.");
});

test("a polish is new for 60 days", async (t) => {
  if (!ready(t)) return;
  const owner = await person("boundary");
  await newBrand("boundary");
  const [older] = await shades("Older", 40, 61);
  await own(owner, older);
  await shades("Just new", 12, 59);
  const said = async () => (await trends(owner)).json.sets.find(fromBrands)?.whyNow;
  assert.equal(await said(), "The main colors of 12 new polishes from a brand you own, seen in the last 60 days.");
  await db.query(`UPDATE shade SET created_at = now() - interval '60 days 1 minute' WHERE brand_id = $1 AND created_at > now() - interval '60 days'`, [brandId]);
  assert.equal(await said(), undefined);
});

test("colors and finishes with a larger share among the new polishes than before are arriving", async (t) => {
  if (!ready(t)) return;
  const viewer = await person("arrivals");
  await newBrand("arrivals");
  // Before: greys and reds. Since: three colors that were rare, in a finish that was rare.
  await shades("Old grey", 300, 200, { colors: ["#808080", "#B11226"] });
  await shades("New color", 90, 10, { colors: ["#1E4D3A", "#F4C2C2", "#1F3A93"], finish: "magnetic" });
  const { status, json } = await trends(viewer);
  assert.equal(status, 200);
  const arriving = json.sets.find((set) => set.title === "Arriving now");
  assert.ok(arriving, "the set is there without owning anything");
  const names = arriving.stops.map((s) => s.name);
  for (const name of ["dark green", "pale pink", "dark blue"]) assert.ok(names.includes(name), `${name} in ${names}`);
  assert.ok(!names.includes("grey") && !names.includes("red"), String(names));
  assert.ok(arriving.finishes.includes("magnetic"));
  assert.match(arriving.whyNow, /^[A-Z].* stand out among the \d+ polishes new to SwatchWatch in the last 60 days\.$/);
  assert.equal(arriving.looks.length, 3);
  assert.ok(!json.sets.some(fromBrands));
});
