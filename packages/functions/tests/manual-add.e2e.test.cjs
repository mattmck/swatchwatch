/**
 * A manual add finds the catalog's polish (lib/manual-add.ts), the `?tone=` SQL (lib/tone-filter.ts)
 * equals the shared `undertone()`, both against a real Postgres. Everything happens inside ONE
 * transaction that is rolled back, but for the two-tabs test, which calls the running host and deletes
 * what it added. Connection and skip rules as in name-duplicates.e2e.test.cjs.
 *
 * Run: node --test tests/manual-add.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");

process.env.REDIS_URL = "";
const { undertone } = require("swatchwatch-shared");
const { findOrCreateShade } = require("../dist/functions/polishes");
const { asAnotherBottle, catalogBrandName, findHeldShadeByName, lockPolishCreates } = require("../dist/lib/manual-add");
const { TONE_SQL } = require("../dist/lib/tone-filter");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

async function connect(t) {
  const skipOrFail = (reason) => {
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
    t.skip(reason);
  };
  const { Client } = require("pg");
  const client = new Client(pgConfig());
  try {
    await client.connect();
    return client;
  } catch (error) {
    skipOrFail(`Postgres is not reachable (${error.message})`);
    return null;
  }
}

test("a manual add takes the catalog's polish instead of making a private copy", async (t) => {
  const client = await connect(t);
  if (!client) return;
  try {
    await client.query("BEGIN");
    const tag = `Pass6 ${process.pid}-${Date.now()}`;
    const id = async (sql, params) => Number((await client.query(sql, params)).rows[0].id);
    const user = (handle) => id(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id AS id`, [`${tag} ${handle}`]);
    const me = await user("me");
    const other = await user("other");
    const brandId = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [tag]);
    await client.query(`INSERT INTO brand_alias (brand_id, alias) VALUES ($1, $2)`, [brandId, `${tag} Nails`]);
    const shade = (name, finishes = [], extra = {}) =>
      id(
        `INSERT INTO shade (brand_id, shade_name_canonical, finishes, status, created_by_user_id, product_category)
         VALUES ($1, $2, $3::text[], $4, $5, $6) RETURNING shade_id AS id`,
        [brandId, name, finishes, extra.status ?? "active", extra.createdBy ?? null, extra.category ?? "color"]
      );
    const add = async (brand, name, finishes = [], options = { matchCatalogName: true }) =>
      Number(
        await findOrCreateShade(
          client, me, await catalogBrandName(client, me, brand), name, finishes[0], undefined, undefined,
          finishes.length ? { mode: "replace", values: finishes } : undefined, options
        )
      );
    const isMine = async (shadeId) =>
      (await client.query(`SELECT status = 'user_submitted' AND created_by_user_id = $2 AS mine FROM shade WHERE shade_id = $1`, [shadeId, me])).rows[0].mine;

    // As store shades are: finishes known, the old single finish empty.
    const red = await shade("Big Apple Red", ["creme"]);
    const unknown = await shade("You’re A Doll");
    assert.equal(await add(tag, "Big Apple Red", ["creme"]), red, "the same finish");
    assert.equal(await add(tag, "Big Apple Red"), red, "no finish picked");
    assert.equal(await add(tag.toLowerCase(), "big apple red", ["creme", "shimmer"]), red, "typed in lower case");
    assert.equal(await add(`${tag} nails`, "Big Apple Red", ["creme"]), red, "another spelling of the brand");
    assert.equal(await add(tag, "You're a doll", ["glitter"]), unknown, "the catalog knows no finish");

    // A different finish is a different polish: the user's own.
    const matte = await add(tag, "Big Apple Red", ["matte"]);
    assert.notEqual(matte, red);
    assert.equal(await isMine(matte), true);

    // Two catalog polishes with the name: only a finish can say which.
    await shade("Twin", ["creme"]);
    const twinGlitter = await shade("Twin", ["glitter"]);
    assert.equal(await add(tag, "twin", ["glitter"]), twinGlitter);
    assert.equal(await isMine(await add(tag, "twin")), true);

    // Never another user's private polish, an accessory or an excluded row.
    const hidden = [
      await shade("Secret", [], { status: "user_submitted", createdBy: other }),
      await shade("Nail File", [], { category: "accessory" }),
      await shade("Mystery Bag", [], { status: "excluded" }),
    ];
    for (const name of ["secret", "nail file", "mystery bag"]) {
      const added = await add(tag, name);
      assert.ok(!hidden.includes(added), name);
      assert.equal(await isMine(added), true, name);
    }
    // A brand only another user's private polish made is not named either.
    const otherBrand = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [`${tag} Private`]);
    await client.query(
      `INSERT INTO shade (brand_id, shade_name_canonical, status, created_by_user_id) VALUES ($1, 'X', 'user_submitted', $2)`,
      [otherBrand, other]
    );
    assert.equal(await catalogBrandName(client, me, `${tag} private`), `${tag} private`);

    // A brand of the user's own, left by an earlier add, does not hide the catalog's.
    const ownBrand = await id(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [tag.toLowerCase()]);
    await client.query(
      `INSERT INTO shade (brand_id, shade_name_canonical, status, created_by_user_id) VALUES ($1, 'Old Copy', 'user_submitted', $2)`,
      [ownBrand, me]
    );
    assert.equal(await catalogBrandName(client, me, tag.toLowerCase()), tag);

    // Already owned: another bottle, and nothing written on it is lost.
    await client.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, notes, rating) VALUES ($1, $2, 2, 'owned', 'Three coats', 5)`,
      [me, red]
    );
    const again = (body, fields = {}) => asAnotherBottle(client, me, red, body, fields);
    assert.deepEqual(await again({ quantity: 1, notes: "new", size: "15ml", rating: 1 }, { rating: 1, status: "owned" }), {
      body: { quantity: 3, size: "15ml" },
      fields: {},
      owned: true,
      added: 1,
    });
    const counts = async (body, fields) => {
      const add = await again(body, fields);
      return [add.body.quantity, add.added, add.fields];
    };
    for (const status of ["wishlist", "destash"]) {
      assert.deepEqual(await counts({ quantity: 2 }, { status }), [2, 0, {}], `asked for ${status}: it stays owned, with its bottles`);
    }
    assert.deepEqual(await counts({ quantity: 1, retry: true }), [2, 0, {}], "an add sent again may be saved already");
    assert.deepEqual(await counts({ quantity: 5, retry: true }), [5, 3, {}]);
    assert.deepEqual(await counts({ quantity: 0 }), [2, 0, {}]);

    // On the list already, under a brand of the user's own: found before the catalog is asked.
    const oldCopy = (await client.query(`SELECT shade_id FROM shade WHERE brand_id = $1`, [ownBrand])).rows[0].shade_id;
    assert.equal(await findHeldShadeByName(client, me, tag, "old copy", []), null, "not on the list");
    await client.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [me, oldCopy]);
    assert.equal(await findHeldShadeByName(client, me, tag, "old copy", ["creme"]), Number(oldCopy));
    assert.equal(await findHeldShadeByName(client, other, tag, "old copy", []), null, "another user's list");
    assert.equal(await findHeldShadeByName(client, me, tag, "big apple red", ["matte"]), null, "another finish");
    const untouched = { body: { quantity: 1, notes: "x" }, fields: { status: "wishlist" } };
    assert.deepEqual(await asAnotherBottle(client, me, unknown, untouched.body, untouched.fields), { ...untouched, owned: false, added: 0 });

    // The CSV import's "add as new" is the user's decision.
    assert.equal(await isMine(await add(tag, "Big Apple Red", ["creme"], {})), true);
  } finally {
    await client.query("ROLLBACK").catch(() => {});
    await client.end();
  }
});

test("the same polish added from two tabs at once waits its turn; another user does not", async (t) => {
  const first = await connect(t);
  if (!first) return;
  const second = await connect(t);
  try {
    await first.query("BEGIN");
    const tag = `Pass6 lock ${process.pid}-${Date.now()}`;
    const { rows } = await first.query(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id AS id`, [tag]);
    const me = Number(rows[0].id);
    await findOrCreateShade(first, me, tag, "Twice");

    await second.query("BEGIN");
    await second.query("SET LOCAL lock_timeout = '300ms'");
    await lockPolishCreates(second, me + 1);
    await assert.rejects(lockPolishCreates(second, me), { code: "55P03" });
    await second.query("ROLLBACK");

    await first.query("ROLLBACK");
    await second.query("BEGIN");
    await lockPolishCreates(second, me);
  } finally {
    await first.end();
    await second?.end();
  }
});

test("two tabs adding, or renaming to, one name leave one polish of that name", async (t) => {
  const base = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${process.env.E2E_OWNER_TOKEN || "dev:1"}`, "Content-Type": "application/json" };
  const send = async (method, route, body) => {
    const response = await fetch(`${base}${route}`, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  try {
    await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    if (process.env.E2E_REQUIRE_HOST === "true") throw error;
    t.skip("the Functions host is not running");
    return;
  }
  const client = await connect(t);
  if (!client) return;
  const brand = `__TEST__TABS__${Date.now()}`;
  const add = (name) => send("POST", "/polishes", { brand, name, status: "owned", quantity: 1 });
  try {
    for (let round = 0; round < 5; round++) {
      // Other capitals too: the caller's own list is searched before the catalog.
      const both = await Promise.all([add(`Twice ${round}`), add(`TWICE ${round}`)]);
      assert.deepEqual(both.map(({ status }) => status), [201, 201]);
      assert.equal(both[0].body.shadeId, both[1].body.shadeId, "one polish, not two");

      const name = `New ${round}`;
      const olds = await Promise.all([add(`Old ${round}`), add(`Older ${round}`)]);
      const renamed = await Promise.all(olds.map(({ body }) => send("PUT", `/polishes/${body.shadeId}`, { brand, name })));
      assert.deepEqual(renamed.map(({ status }) => status).sort(), [200, 409], "the second rename is told the name is taken");
      const { rows } = await client.query(
        `SELECT count(*)::int AS n FROM shade s JOIN brand b USING (brand_id) WHERE b.name_canonical = $1 AND s.shade_name_canonical = $2`,
        [brand, name]
      );
      assert.equal(rows[0].n, 1, "one polish of that name");
    }
  } finally {
    const mine = `SELECT shade_id FROM shade WHERE brand_id IN (SELECT brand_id FROM brand WHERE name_canonical = $1)`;
    await client.query(`DELETE FROM user_inventory_item WHERE shade_id IN (${mine})`, [brand]);
    await client.query(`DELETE FROM shade WHERE shade_id IN (${mine})`, [brand]);
    await client.query(`DELETE FROM brand WHERE name_canonical = $1`, [brand]);
    await client.end();
  }
});

test("another bottle sent again after no answer: a scan knows whether the first one was saved", async (t) => {
  const base = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${process.env.E2E_OWNER_TOKEN || "dev:1"}`, "Content-Type": "application/json" };
  const send = async (method, route, body) => {
    const response = await fetch(`${base}${route}`, { method, headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    return { status: response.status, body: await response.json().catch(() => ({})) };
  };
  try {
    await fetch(`${base}/health`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    if (process.env.E2E_REQUIRE_HOST === "true") throw error;
    t.skip("the Functions host is not running");
    return;
  }
  const client = await connect(t);
  if (!client) return;
  const brand = `__TEST__RETRY__${Date.now()}`;
  const scans = [];
  try {
    const { body: polish } = await send("POST", "/polishes", { brand, name: "Again", status: "owned", quantity: 3 });
    const byId = { shadeId: polish.shadeId };
    const byName = { brand, name: "Again" };
    const start = async () => {
      const { body } = await send("POST", "/capture/start", { metadata: {} });
      scans.push(body.captureId);
      return body.captureId;
    };
    const add = async (body) => {
      const res = await send("POST", "/polishes", { status: "owned", addBottle: true, ...body });
      assert.equal(res.status, 201, JSON.stringify(res.body));
      return [res.body.quantity, res.body.saved.anotherBottle ?? false];
    };
    let count = 3;
    for (const named of [byId, byName]) {
      const isNamed = named === byName;
      const what = isNamed ? "by name" : "by id";
      const captureId = await start();
      // The first try never got there: `retry` is all the server sees, and nothing is saved for the scan.
      assert.deepEqual(await add({ ...named, captureId, retry: true }), [++count, isNamed], `${what}, scan not saved: it adds`);
      assert.deepEqual(await add({ ...named, captureId, retry: true }), [count, false], `${what}, scan saved: it adds nothing`);
      assert.deepEqual(await add({ ...named, captureId }), [count, false], `${what}, the same without "retry"`);
      assert.deepEqual(await add({ ...named, retry: true }), [count, false], `${what}, no scan: nobody knows, so it adds nothing`);
    }

    // Asked for another list by name, an owned polish stays, and nothing claims that a bottle was added.
    for (const status of ["wishlist", "destash"]) {
      const { body } = await send("POST", "/polishes", { ...byName, status, quantity: 2 });
      assert.deepEqual([body.status, body.quantity, body.saved], ["owned", count, { as: "private", alreadyHeld: true }], status);
    }
  } finally {
    await client.query(`DELETE FROM capture_session WHERE capture_uuid = ANY($1::uuid[])`, [scans.filter(Boolean)]);
    const mine = `SELECT shade_id FROM shade WHERE brand_id IN (SELECT brand_id FROM brand WHERE name_canonical = $1)`;
    await client.query(`DELETE FROM user_inventory_item WHERE shade_id IN (${mine})`, [brand]);
    await client.query(`DELETE FROM shade WHERE shade_id IN (${mine})`, [brand]);
    await client.query(`DELETE FROM brand WHERE name_canonical = $1`, [brand]);
    await client.end();
  }
});

test("?tone= selects exactly the colors undertone() calls that", async (t) => {
  const client = await connect(t);
  if (!client) return;
  try {
    const hexes = [];
    for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
      hexes.push(`#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`);
    }
    const { rows } = await client.query(
      `SELECT hex, ${TONE_SQL.warm} AS warm, ${TONE_SQL.cool} AS cool, ${TONE_SQL.neutral} AS neutral
       FROM (SELECT hex, lab[1] AS oklab_l, lab[2] AS oklab_a, lab[3] AS oklab_b
             FROM (SELECT hex, hex_to_oklab(hex) AS lab FROM unnest($1::text[]) AS hex) x) s`,
      [hexes]
    );
    assert.equal(rows.length, hexes.length);
    const wrong = rows.filter((row) => ["warm", "cool", "neutral"].some((tone) => row[tone] !== (undertone(row.hex) === tone)));
    assert.deepEqual(wrong, []);
    const none = await client.query(
      `SELECT (${TONE_SQL.warm}) IS TRUE AS warm, (${TONE_SQL.cool}) IS TRUE AS cool, (${TONE_SQL.neutral}) IS TRUE AS neutral
       FROM (SELECT NULL::float8 AS oklab_l, NULL::float8 AS oklab_a, NULL::float8 AS oklab_b) s`
    );
    assert.deepEqual(none.rows[0], { warm: false, cool: false, neutral: false }, "a polish without a color has no tone");
  } finally {
    await client.end();
  }
});
