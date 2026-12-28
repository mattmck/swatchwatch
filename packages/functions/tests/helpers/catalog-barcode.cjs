/**
 * Database seeding shared by the end-to-end suites: test shades of a suite's own
 * (`createTestShade`), and catalog barcodes for the suites that scan one, the API suite
 * (`capture-replay.e2e.test.cjs`) and the browser smoke test (`apps/web/e2e/rapid-add.spec.ts`).
 * There is no API that writes a catalog `barcode` row (only ingestion and the backfill, from
 * connector products), so the row is written through the production `upsertShadeBarcodes` on a
 * direct connection to the Postgres the local Functions host uses. Needs a built `dist`.
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

/**
 * Postgres connection settings for a suite that writes to the database itself. The database has to be
 * named in the environment, by `DATABASE_URL` or `PGDATABASE`, and be the one the tested Functions
 * host uses: the name in local.settings.json is usually the shared one, which a run against another
 * host must never write to (#1014). The other missing PG* values do come from that file.
 */
function pgConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 };
  if (!process.env.PGDATABASE) {
    throw new Error(
      "These tests write to Postgres and no database is named. Set PGDATABASE (or DATABASE_URL) to the database of " +
        "the Functions host under test, e.g. PGDATABASE=swatchwatch_e2e. local.settings.json is not used for this."
    );
  }
  let values = {};
  try {
    values = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    // CI has only the environment.
  }
  const pick = (key) => process.env[key] || values[key] || undefined;
  return {
    host: pick("PGHOST"),
    port: pick("PGPORT") ? Number(pick("PGPORT")) : undefined,
    database: process.env.PGDATABASE,
    user: pick("PGUSER"),
    password: pick("PGPASSWORD"),
    connectionTimeoutMillis: 5000,
  };
}

/** Links the EAN-13 `code` to the shade as a catalog `barcode` row (idempotent), or throws. */
async function linkCatalogBarcode(client, shadeId, code) {
  const { upsertShadeBarcodes, normalizeGtin } = require("../../dist/lib/barcodes");
  const gtin = normalizeGtin(code, "ean_13");
  const result = await upsertShadeBarcodes(client, { shadeId, gtins: [gtin], source: "admin" });
  assert.deepEqual(
    result.conflicts,
    [],
    `GTIN ${code} already belongs to another shade: ${JSON.stringify(result.conflicts)}`
  );
}

/**
 * Finds or creates an active catalog shade carrying the barcode `gtin` and returns its id.
 * Idempotent: re-runs reuse the brand, the shade and the barcode row.
 */
async function seedCatalogShade({ brand, name, gtin }) {
  const { Client } = require("pg");
  const client = new Client(pgConfig());
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO brand (name_canonical) VALUES ($1) ON CONFLICT (name_canonical) DO NOTHING",
      [brand]
    );
    const find = () =>
      client.query(
        `SELECT s.shade_id AS id FROM shade s JOIN brand b ON b.brand_id = s.brand_id
         WHERE b.name_canonical = $1 AND s.shade_name_canonical = $2
         ORDER BY s.shade_id LIMIT 1`,
        [brand, name]
      );
    let found = await find();
    if (found.rows.length === 0) {
      await client.query(
        `INSERT INTO shade (brand_id, shade_name_canonical, status)
         SELECT brand_id, $2, 'active' FROM brand WHERE name_canonical = $1`,
        [brand, name]
      );
      found = await find();
    }
    const shadeId = Number(found.rows[0].id);
    await linkCatalogBarcode(client, shadeId, gtin);
    await client.query("COMMIT");
    return String(shadeId);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Creates a shade for one suite's own use on the connected `client` and returns its numeric id, so a
 * suite that needs "a shade nobody holds" never picks another suite's row (the suites run in
 * parallel). Use a `__TEST__…` brand, which the account-deletion suite's catalog fingerprint leaves
 * out, and a name with the run id. The caller removes it with `deleteTestShades`.
 */
async function createTestShade(client, { brand, name, status = "active", createdByUserId = null }) {
  await client.query("INSERT INTO brand (name_canonical) VALUES ($1) ON CONFLICT (name_canonical) DO NOTHING", [brand]);
  const { rows } = await client.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, status, created_by_user_id)
     SELECT brand_id, $2, $3, $4 FROM brand WHERE name_canonical = $1
     RETURNING shade_id AS id`,
    [brand, name, status, createdByUserId]
  );
  return Number(rows[0].id);
}

/** Removes shades made by `createTestShade`, with any inventory rows and catalog barcodes on them. */
async function deleteTestShades(client, shadeIds) {
  await client.query("DELETE FROM user_inventory_item WHERE shade_id = ANY($1::bigint[])", [shadeIds]);
  await client.query(
    "DELETE FROM barcode WHERE sku_id IN (SELECT sku_id FROM sku WHERE shade_id = ANY($1::bigint[]))",
    [shadeIds]
  );
  await client.query("DELETE FROM sku WHERE shade_id = ANY($1::bigint[])", [shadeIds]);
  await client.query("DELETE FROM shade WHERE shade_id = ANY($1::bigint[])", [shadeIds]);
}

/**
 * One user's inventory row for a shade, read from the database itself (not from an answer of the API),
 * with its events since it was made; null when there is none.
 */
async function readInventoryRow(shadeId, userId) {
  const { Client } = require("pg");
  const client = new Client(pgConfig());
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT ui.status, ui.quantity, ui.notes, ui.rating, ui.tags, ui.size_display AS size,
              ARRAY(SELECT ie.event_type FROM inventory_event ie
                    WHERE ie.inventory_item_id = ui.inventory_item_id AND ie.created_at >= ui.created_at ORDER BY ie.inventory_event_id) AS events
       FROM user_inventory_item ui
       WHERE ui.shade_id = $1 AND ui.user_id = $2`,
      [shadeId, userId]
    );
    return rows[0] ?? null;
  } finally {
    await client.end().catch(() => {});
  }
}

module.exports = { readInventoryRow, pgConfig, linkCatalogBarcode, seedCatalogShade, createTestShade, deleteTestShades };
