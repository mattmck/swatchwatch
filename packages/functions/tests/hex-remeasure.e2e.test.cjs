/**
 * Measuring stored colors again (`lib/hex-remeasure.ts`, #1129) beside the colors somebody decided: a
 * vendor hex from a label (`manual_label`), a user's pick, and the two colors of a thermal (#1070).
 * Needs a migrated Postgres only. Each case runs in a transaction that is rolled back; no photo is read.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");
const { runHexRemeasureBatch } = require("../dist/lib/hex-remeasure");
const { readExtraColor } = require("../dist/lib/extra-color");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const GUESSED = "#A500B5";
const MEASURED = "#5A0227";
const PINK = "#F4C2C2";
const PHOTO = [
  { hex: "#FFFFFF", fraction: 0.5005 },
  { hex: MEASURED, fraction: 0.1548 },
];

let db = null;
let unavailable = null;

before(async () => {
  const { Client } = require("pg");
  let client;
  try {
    client = new Client({ ...pgConfig(), connectionTimeoutMillis: 5000 });
    await client.connect();
    await client.query("SELECT 1 FROM shade_extra_color LIMIT 1");
    db = client;
  } catch (error) {
    await client?.end().catch(() => {});
    unavailable = `Postgres is not reachable or not migrated: ${error.message}`;
  }
});
after(() => db?.end());

function dbTest(name, run) {
  test(name, async (t) => {
    if (!db) {
      if (REQUIRE_HOST) assert.fail(unavailable);
      return t.skip(unavailable);
    }
    await db.query("BEGIN");
    try {
      await run();
    } finally {
      await db.query("ROLLBACK");
    }
  });
}

const insert = async (sql, params) => (await db.query(sql, params)).rows[0].id;

/** A catalog polish whose detected color no photo confirmed, with a store photo. */
async function shade(name, columns = {}) {
  const brand = await insert(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id::text AS id`, [
    `Remeasure ${name} ${RUN}`,
  ]);
  const all = {
    brand_id: brand,
    shade_name_canonical: name,
    status: "active",
    detected_hex: GUESSED,
    detected_hex_method: "vision-direct",
    ...columns,
  };
  const names = Object.keys(all);
  const places = names.map((_, index) => `$${index + 1}`);
  const id = await insert(
    `INSERT INTO shade (${names.join(", ")}) VALUES (${places.join(", ")}) RETURNING shade_id::text AS id`,
    Object.values(all)
  );
  const image = await insert(
    `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('source', 1, $1) RETURNING image_id::text AS id`,
    [`remeasure-${id}-${RUN}`]
  );
  await db.query(`INSERT INTO swatch (shade_id, swatch_type, image_id_original) VALUES ($1, 'source_product', $2)`, [
    id,
    image,
  ]);
  return id;
}

/** A second color, checked beside `firstHex`, or by nobody when that is null. */
async function secondColor(id, firstHex) {
  const admin = await insert(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id::text AS id`, [
    `remeasure-${id}-${RUN}`,
  ]);
  await db.query(
    `INSERT INTO shade_extra_color (shade_id, position, hex, role, set_by_user_id, checked_at, checked_by_user_id, checked_first_hex)
     VALUES ($1, 1, $2, 'warm', $3, $4, $5, $6)`,
    [id, PINK, admin, firstHex && new Date(), firstHex && admin, firstHex]
  );
}

const stored = async (id) =>
  (await db.query(`SELECT to_jsonb(s) - 'updated_at' - 'hex_agreement' AS shade FROM shade s WHERE shade_id = $1`, [id])).rows[0].shade;
const extraRow = async (id) => (await db.query(`SELECT * FROM shade_extra_color WHERE shade_id = $1`, [id])).rows;
const inventory = async () =>
  (await db.query(`SELECT count(*)::int AS n, max(updated_at) AS at FROM user_inventory_item`)).rows[0];
const checkedAt = async (id) => (await readExtraColor(db, id)).color.checkedAt;

const remeasureFrom = (id, measure = async () => PHOTO) =>
  runHexRemeasureBatch(
    { query: (sql, params) => db.query(sql, params), measure, concurrency: 1 },
    { afterShadeId: Number(id) - 1, limit: 100, dryRun: false }
  );

for (const source of ["manual_label", "user", "vendor"]) {
  dbTest(`a ${source} color stays, and only the detected one below it changes`, async () => {
    const id = await shade(`Own ${source}`, { vendor_hex: "#4B1F47", vendor_hex_source: source });
    const was = await stored(id);
    const owned = await inventory();
    const result = await remeasureFrom(id);
    assert.deepEqual(result.changes.map(({ shadeId, to }) => [shadeId, to]), [[Number(id), MEASURED]]);
    // The OKLAB columns are generated from the color that is shown, so they stay too (`hex_agreement` compares both).
    assert.deepEqual(await stored(id), { ...was, detected_hex: MEASURED, detected_hex_method: "vision-snap" });
    assert.deepEqual(await inventory(), owned);
  });
}

dbTest("a thermal whose two colors were checked keeps both and its check", async () => {
  const id = await shade("Checked", { finishes: ["thermal"] });
  await secondColor(id, GUESSED);
  const was = [await stored(id), await extraRow(id)];
  assert.ok(await checkedAt(id), "the check counts before the run");
  const result = await remeasureFrom(id);
  assert.deepEqual([result.scanned, result.updated], [0, 0]);
  assert.deepEqual([await stored(id), await extraRow(id)], was);
  assert.ok(await checkedAt(id));
});

dbTest("a check made while the photo was being measured holds too", async () => {
  const id = await shade("Checked meanwhile", { finishes: ["thermal"] });
  const result = await remeasureFrom(id, async () => {
    await secondColor(id, GUESSED);
    return PHOTO;
  });
  assert.deepEqual([result.measured, result.updated, result.unchanged], [1, 0, 1]);
  assert.equal((await stored(id)).detected_hex, GUESSED);
  assert.ok(await checkedAt(id));
});

dbTest("a thermal without a check that counts gets its first color measured; its second is not touched", async () => {
  const never = await shade("Never checked", { finishes: ["thermal"] });
  await secondColor(never, null);
  // Checked beside another first color, so the check no longer counts.
  const outdated = await shade("Checked before", { finishes: ["thermal"] });
  await secondColor(outdated, "#112233");
  const extras = [await extraRow(never), await extraRow(outdated)];
  const result = await remeasureFrom(never);
  assert.deepEqual(result.changes.map(({ shadeId }) => shadeId), [Number(never), Number(outdated)]);
  assert.deepEqual([await extraRow(never), await extraRow(outdated)], extras);
  assert.deepEqual([await checkedAt(never), await checkedAt(outdated)], [null, null]);
});
