/**
 * Two ingestion jobs that list the same new polish at the same moment make one shade (the per-brand
 * advisory lock in materializePreparedHoloTacoRecord). No unique index would stop the second one.
 *
 * Uses real transactions on several connections, so it cannot roll back: it removes its own rows at the
 * end. Needs a migrated Postgres (the PG* values of the environment or local.settings.json). Skips when
 * the database cannot be reached, unless E2E_REQUIRE_HOST=true.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
for (const [key, value] of Object.entries(localSettings())) if (/^PG/.test(key)) process.env[key] ??= value;
delete process.env.AZURE_STORAGE_CONNECTION; // no image work

function localSettings() {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    return {};
  }
}

test("two jobs that meet on a new polish create one shade", async (t) => {
  const { query, closePool } = require("../dist/lib/db");
  const { materializeHoloTacoRecords, upsertExternalProducts } = require("../dist/lib/ingestion-repo");
  try {
    await query("SELECT 1", []);
  } catch (error) {
    await closePool().catch(() => {});
    if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but Postgres is not reachable (${error.message})`);
    return t.skip(`Postgres is not reachable (${error.message})`);
  }
  // `__TEST__`: the account-deletion suite, which runs at the same time, leaves such rows out of its check.
  const tag = `__TEST__race-${process.pid}-${Date.now()}`;
  const brand = `${tag} Race`;
  const sources = [];
  try {
    // The brand exists: creating it would make the second job wait on its unique name and hide the race.
    await query(
      `WITH made AS (INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id)
       INSERT INTO brand_alias (brand_id, alias) SELECT brand_id, $2 FROM made`,
      [brand, `${tag} by another name`]
    );
    for (const kind of ["one", "two", "three"]) {
      const source = await query(
        `INSERT INTO data_source (name, source_type, metadata) VALUES ($1, 'api', '{"kind": "retailer"}') RETURNING data_source_id::int AS id`,
        [`${tag}-${kind}`]
      );
      sources.push(source.rows[0].id);
    }
    const record = (name, source) => ({
      externalId: `${tag}-${name}-${source}`,
      gtin: null,
      raw: { title: name },
      // One source knows the brand by its alias: the jobs still have to meet.
      normalized: { source: "Race", brand: source === sources[0] ? `${tag} by another name` : brand, name, rawTitle: name, productType: "Nail Polish", productCategory: "color", tags: [], finishes: [], collections: [], images: [], imageUrls: [] },
    });
    for (let round = 0; round < 8; round += 1) {
      const name = `New Polish ${"abcdefgh"[round]}`;
      const run = async (source) => {
        const records = [record(name, source)];
        await upsertExternalProducts(source, records);
        await materializeHoloTacoRecords(source, records, { sourceKind: "retailer", sourceName: `${tag}`, detectHexFromImage: false });
      };
      // Every job ends before the rows are checked or cleaned up, also when one of them fails.
      const ended = await Promise.allSettled(sources.map(run));
      for (const job of ended) if (job.status === "rejected") throw job.reason;
      const shades = await query(
        `SELECT s.shade_id, (SELECT count(*)::int FROM shade_source_product p WHERE p.shade_id = s.shade_id) AS listings
         FROM shade s JOIN brand b USING (brand_id) WHERE b.name_canonical = $1 AND s.shade_name_canonical = $2`,
        [brand, name]
      );
      assert.deepEqual(shades.rows.map((row) => row.listings), [3], `${name}: one shade with all three listings`);
    }
  } finally {
    const own = `(SELECT shade_id FROM shade s JOIN brand b USING (brand_id) WHERE b.name_canonical = $1)`;
    await query(`DELETE FROM shade_source_product WHERE shade_id IN ${own}`, [brand]).catch(() => {});
    await query(`DELETE FROM shade_alias WHERE shade_id IN ${own}`, [brand]).catch(() => {});
    await query(`DELETE FROM shade WHERE brand_id IN (SELECT brand_id FROM brand WHERE name_canonical = $1)`, [brand]).catch(() => {});
    await query(`DELETE FROM external_product WHERE data_source_id = ANY($1::int[])`, [sources]).catch(() => {});
    await query(`DELETE FROM data_source WHERE data_source_id = ANY($1::int[])`, [sources]).catch(() => {});
    await query(`DELETE FROM brand_alias WHERE alias = $1`, [`${tag} by another name`]).catch(() => {});
    await query(`DELETE FROM brand WHERE name_canonical = $1`, [brand]).catch(() => {});
    await closePool().catch(() => {});
  }
});
