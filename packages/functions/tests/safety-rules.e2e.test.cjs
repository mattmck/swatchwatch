/**
 * Rules that keep a user's data private or in place, against a real Postgres. The unit tests of these
 * statements use a fake database that looks at the SQL text, so they pass with a rule commented out.
 *
 * Connection and skip rules as in name-duplicates.e2e.test.cjs. Everything but the rollback test runs in
 * a transaction that is rolled back; that one writes nothing if the code under test is right.
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

process.env.REDIS_URL = "";
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
} catch {
  settings = {};
}
for (const [key, value] of Object.entries(settings)) if (/^PG/.test(key)) process.env[key] ??= value;

const { transaction, query, closePool } = require("../dist/lib/db");
const { PUBLIC_ITEMS_SQL } = require("../dist/functions/wishlist-share");
const { buildCandidateSql, loadImageAssetReferences, userMediaUrlLikePrefix } = require("../dist/lib/orphan-media-sweep");

const tag = `safety-${process.pid}-${Date.now()}`;

class Undo extends Error {}

/** Runs `body` in a transaction that is always rolled back; skips, and answers false, without a database. */
async function rolledBack(t, body) {
  try {
    await query("SELECT 1", []);
  } catch (error) {
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but Postgres is not reachable (${error.message})`);
    t.skip(`Postgres is not reachable (${error.message})`);
    return false;
  }
  await transaction(async (client) => {
    await body(client, async (sql, params) => Number((await client.query(sql, params)).rows[0].id));
    throw new Undo();
  }).catch((error) => {
    if (!(error instanceof Undo)) throw error;
  });
  return true;
}

test.after(() => closePool());

test("a shared wishlist shows wishes only, and no private shade", async (t) => {
  await rolledBack(t, async (client, id) => {
    const user = (name) => id(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id AS id`, [`${tag}-${name}`]);
    const [owner, other] = [await user("owner"), await user("other")];
    const brand = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [tag]);
    const add = async (who, name, status, shadeStatus = "active") => {
      const shade = await id(
        `INSERT INTO shade (brand_id, shade_name_canonical, status, created_by_user_id) VALUES ($1, $2, $3, $4) RETURNING shade_id AS id`,
        [brand, name, shadeStatus, shadeStatus === "user_submitted" ? who : null]
      );
      await client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, $3)`, [who, shade, status]);
    };
    await add(owner, "Wished", "wishlist");
    await add(owner, "Owned", "owned");
    await add(owner, "Finished", "archived");
    await add(owner, "Giving away", "destash");
    await add(owner, "My private mix", "wishlist", "user_submitted");
    await add(other, "Someone else's wish", "wishlist");
    const shown = await client.query(PUBLIC_ITEMS_SQL, [owner]);
    assert.deepEqual(shown.rows.map((row) => row.name), ["Wished"]);
  });
});

test("the orphan sweep picks no photo that is still in use", async (t) => {
  await rolledBack(t, async (client, id) => {
    const user = await id(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id AS id`, [`${tag}-photos`]);
    const image = (name, age = "3 days") =>
      id(
        `INSERT INTO image_asset (owner_type, owner_id, storage_url, copyright_status, captured_at)
         VALUES ('user', $1, $2, 'user_uploaded', now() - $3::interval) RETURNING image_id AS id`,
        [user, `https://store.example/nail-photos/${user}/${name}.jpg`, age]
      );
    const [orphan, nail, mani] = [await image("orphan"), await image("nail"), await image("mani")];
    await image("just-uploaded", "1 minute");
    const brand = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [`${tag}-photos`]);
    const shade = await id(`INSERT INTO shade (brand_id, shade_name_canonical, status) VALUES ($1, 'X', 'active') RETURNING shade_id AS id`, [brand]);
    const item = await id(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned') RETURNING inventory_item_id AS id`,
      [user, shade]
    );
    await client.query(
      `INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type, width, height, size_bytes) VALUES ($1, $2, 'image/jpeg', 1, 1, 1)`,
      [item, nail]
    );
    await client.query(`INSERT INTO manicure (user_id, worn_on, photo_image_id) VALUES ($1, '2026-12-01', $2)`, [user, mani]);
    const picked = await client.query(buildCandidateSql(await loadImageAssetReferences(client)), [86_400, orphan - 1, 100, userMediaUrlLikePrefix("nail-photos")]);
    assert.deepEqual(picked.rows.map((row) => Number(row.imageId)), [orphan]);
  });
});

test("a transaction that fails leaves nothing behind", async (t) => {
  if (!(await rolledBack(t, async () => {}))) return;
  const name = `${tag}-half-done`;
  try {
    await assert.rejects(
      transaction(async (client) => {
        await client.query(`INSERT INTO brand (name_canonical) VALUES ($1)`, [name]);
        throw new Error("the second step failed");
      }),
      /the second step failed/
    );
    const left = await query(`SELECT 1 FROM brand WHERE name_canonical = $1`, [name]);
    assert.equal(left.rows.length, 0);
  } finally {
    await query(`DELETE FROM brand WHERE name_canonical = $1`, [name]).catch(() => {});
  }
});
