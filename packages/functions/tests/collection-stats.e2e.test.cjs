/**
 * End-to-end test of the collection stats (#1003): `GET /api/stats/collection` against real Postgres,
 * for two users with overlapping polishes and two currencies.
 *
 * Both users are new and hold some of the same shades, with other prices, dates and manis, so a query
 * that forgets its user or mixes currencies changes the expected numbers. Manis are logged and removed
 * through the API, and "untried" is compared with the polish list it links to.
 *
 * Runs against a live local Functions host started with AUTH_DEV_BYPASS=true (default
 * http://localhost:7071/api), and needs the host's Postgres (PG* / DATABASE_URL, missing values filled
 * from local.settings.json) to create the users and shades. It skips when the host or the database is
 * missing, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job), where that fails instead.
 *
 * Run: node --test tests/collection-stats.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Distinct from the other suites' test brands so cleanups never collide.
const BRAND_A = "__TEST__STATS__A";
const BRAND_B = "__TEST__STATS__B";

async function api(route, { method = "GET", user, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      ...(user ? { Authorization: `Bearer dev:${user}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text ? JSON.parse(text) : null };
}

async function ok(route, options, status = 200) {
  const res = await api(route, options);
  assert.equal(res.status, status, `${options?.method ?? "GET"} ${route} → ${res.status} ${res.text.slice(0, 200)}`);
  return res.json;
}

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

/** The first of the month `back` months ago, UTC like the stats' months. */
function monthStart(back) {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 10);
}

const spendIn = (stats, currency) => stats.spend.currencies.find((group) => group.currency === currency);
const costIn = (stats, currency) => stats.costPerWear.currencies.find((group) => group.currency === currency);
const brandTotals = (group) => group.byBrand.map((entry) => [entry.brand, entry.total, entry.itemCount]);
const monthsWithSpend = (group) =>
  group.byMonth.filter((month) => month.itemCount > 0).map((month) => [month.month, month.total]);

test("collection stats, end to end with two users and two currencies (#1003)", async (t) => {
  try {
    await fetch(`${BASE}/config/flags`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    return skipOrFail(t, `Functions host not reachable at ${BASE} (${error.cause?.code || error.name})`);
  }
  const { Client } = require("pg");
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    return skipOrFail(t, `Postgres not reachable (${error.code || error.message})`);
  }

  const users = [];
  const shades = [];
  const skus = [];
  const createUser = async (label) => {
    const externalId = `e2e-stats-${RUN_ID}-${label}`;
    const { rows } = await db.query(
      `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`,
      [externalId]
    );
    await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [rows[0].id, externalId]);
    users.push(rows[0].id);
    return rows[0].id;
  };
  const createShade = async (brand, label, category = "color") => {
    const id = await createTestShade(db, { brand, name: `Stats ${label} ${RUN_ID}` });
    await db.query(`UPDATE shade SET product_category = $2 WHERE shade_id = $1`, [id, category]);
    shades.push(id);
    return id;
  };
  const hold = (user, shadeId, { status = "owned", quantity = 1, price = null, currency = null, bought = null } = {}) =>
    db.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, purchase_price, purchase_currency, purchase_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [user, shadeId, quantity, status, price, currency, bought]
    );
  const statsOf = (user) => ok("/stats/collection", { user });
  const logMani = (user, shadeId, wornOn) =>
    ok("/manicures", { method: "POST", user, body: { wornOn, polishes: [{ shadeId }] } }, 201);
  /** What the "Untried" link opens. */
  const untriedList = async (user) =>
    ok("/polishes?status=owned&untried=true&pageSize=100", { user });

  try {
    const ann = await createUser("ann");
    const bea = await createUser("bea");
    const red = await createShade(BRAND_A, "red");
    const blue = await createShade(BRAND_A, "blue");
    const flakes = await createShade(BRAND_B, "flakes", "topper");
    const green = await createShade(BRAND_B, "green");
    const base = await createShade(BRAND_B, "base", "base_coat");
    const top = await createShade(BRAND_B, "top", "top_coat");
    const serum = await createShade(BRAND_B, "serum", "treatment");
    const file = await createShade(BRAND_B, "file", "accessory");

    await hold(ann, red, { price: "12.30", currency: "USD", bought: monthStart(0), quantity: 3 });
    await hold(ann, blue, { price: "20.00", currency: "EUR", bought: monthStart(2) });
    await hold(ann, flakes, { price: "8.10", currency: "USD", bought: monthStart(2) });
    await hold(ann, green, { status: "destash", price: "5.00", currency: "USD", bought: monthStart(20) });
    await hold(ann, base, { price: "9.99", currency: "EUR", bought: monthStart(0) });
    await hold(ann, top);
    await hold(ann, serum);
    await hold(ann, file, { price: "3.00", currency: "USD", bought: monthStart(0) });

    // The same red and base coat, at prices that would show in any total they leaked into.
    await hold(bea, red, { price: "1000.00", currency: "EUR", bought: monthStart(0) });
    await hold(bea, base, { price: "2000.00", currency: "USD", bought: monthStart(0) });
    await hold(bea, green, { status: "wishlist", price: "4000.00", currency: "USD" });

    await t.test("refuses a caller who is not signed in, and answers a preflight", async () => {
      assert.equal((await api("/stats/collection")).status, 401);
      const preflight = await fetch(`${BASE}/stats/collection`, {
        method: "OPTIONS",
        headers: { Origin: "http://localhost:3000", "Access-Control-Request-Method": "GET" },
      });
      assert.ok(preflight.status < 300, `OPTIONS → ${preflight.status}`);
    });

    await t.test("counts every row in the totals, and only color polishes and toppers as untried", async () => {
      const stats = await statsOf(ann);
      assert.deepEqual(stats.totals, { byStatus: { owned: 7, wishlist: 0, destash: 1, archived: 0 }, total: 8 });
      assert.deepEqual(stats.untried, { owned: 3, untried: 3, percent: 100 });
      assert.deepEqual(stats.wornVsWaiting, { worn: 0, waiting: 3 });

      const list = await untriedList(ann);
      assert.equal(list.total, stats.untried.untried);
      assert.deepEqual(list.polishes.map((p) => Number(p.id)).sort((a, b) => a - b), [red, blue, flakes].sort((a, b) => a - b));
      const all = await ok("/polishes?status=owned&pageSize=100", { user: ann });
      assert.equal(all.total, stats.totals.byStatus.owned);
      assert.deepEqual(all.polishes.filter((p) => p.isUntried).length, stats.untried.untried, "the badge follows the rule");
    });

    await t.test("spend: per row, per currency, coats included, tools not", async () => {
      const stats = await statsOf(ann);
      assert.equal(stats.spend.currencies.length, 2);
      const usd = spendIn(stats, "USD");
      const eur = spendIn(stats, "EUR");
      assert.equal(usd.total, 25.4, "12.30 once for three bottles + 8.10 + 5.00 destashed");
      assert.equal(eur.total, 29.99);
      assert.deepEqual(brandTotals(usd), [[BRAND_B, 13.1, 2], [BRAND_A, 12.3, 1]]);
      assert.deepEqual(brandTotals(eur), [[BRAND_A, 20, 1], [BRAND_B, 9.99, 1]]);
      const month = (back) => monthStart(back).slice(0, 7);
      assert.deepEqual(monthsWithSpend(usd), [[month(2), 8.1], [month(0), 12.3]]);
      assert.deepEqual(monthsWithSpend(eur), [[month(2), 20], [month(0), 9.99]]);
      assert.equal(usd.byMonth.length, 12);
      assert.deepEqual([stats.spend.pricedCount, stats.spend.unpricedCount], [5, 2], "top coat and serum have no price");
    });

    await t.test("a logged mani moves the wear numbers of its user at once, an undone one moves them back", async () => {
      const beasBefore = await statsOf(bea);
      await logMani(ann, red, monthStart(1));
      const second = await logMani(ann, red, monthStart(2));
      await logMani(ann, base, monthStart(1));

      const worn = await statsOf(ann);
      assert.deepEqual(worn.untried, { owned: 3, untried: 2, percent: 66.7 });
      assert.equal((await untriedList(ann)).total, 2);
      assert.deepEqual(worn.wornVsWaiting, { worn: 1, waiting: 2 });
      assert.deepEqual(worn.mostWorn.map((e) => [Number(e.shadeId), e.wearCount]), [[red, 2]], "a base coat is no favourite");
      assert.deepEqual(costIn(worn, "USD").best.map((e) => [Number(e.shadeId), e.costPerWear]), [[red, 6.15]]);
      assert.deepEqual([costIn(worn, "EUR").wornCount, costIn(worn, "EUR").pricedUnwornCount], [0, 1]);

      await ok(`/manicures/${second.id}`, { method: "DELETE", user: ann });
      const undone = await statsOf(ann);
      assert.deepEqual(undone.mostWorn.map((e) => e.wearCount), [1]);
      assert.equal(costIn(undone, "USD").best[0].costPerWear, 12.3);

      const beasAfter = await statsOf(bea);
      assert.deepEqual({ ...beasAfter, generatedAt: null }, { ...beasBefore, generatedAt: null });
    });

    await t.test("the export marks the same polishes untried, and a row with only a SKU never", async () => {
      const { rows } = await db.query(
        `INSERT INTO sku (brand_id, shade_id, product_name) SELECT brand_id, shade_id, $2 FROM shade WHERE shade_id = $1
         RETURNING sku_id AS id`,
        [green, `Stats sku ${RUN_ID}`]
      );
      skus.push(rows[0].id);
      const before = await statsOf(ann);
      await db.query(`INSERT INTO user_inventory_item (user_id, sku_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [ann, rows[0].id]);
      const exported = await ok("/polishes/export?format=json&status=owned", { user: ann });
      assert.equal(exported.items.length, 8, "7 polishes and the SKU");
      const untried = exported.items.filter((entry) => entry.isUntried).map((entry) => Number(entry.shadeId));
      assert.deepEqual(untried.sort((a, b) => a - b), [blue, flakes].sort((a, b) => a - b));
      assert.equal(untried.length, before.untried.untried);
      assert.deepEqual((await statsOf(ann)).untried, before.untried);
      assert.equal((await untriedList(ann)).total, before.untried.untried);
    });

    await t.test("the other user sees only what is theirs", async () => {
      await logMani(bea, red, monthStart(3));
      const beas = await statsOf(bea);
      assert.deepEqual(beas.totals.byStatus, { owned: 2, wishlist: 1, destash: 0, archived: 0 });
      assert.deepEqual(beas.untried, { owned: 1, untried: 0, percent: 0 });
      assert.equal(spendIn(beas, "EUR").total, 1000);
      assert.equal(spendIn(beas, "USD").total, 2000, "a wishlist price is not spend");
      assert.deepEqual(beas.mostWorn.map((e) => [Number(e.shadeId), e.wearCount]), [[red, 1]]);
      assert.equal(costIn(beas, "EUR").best[0].costPerWear, 1000);
      assert.equal(beas.wishlist.count, 1);

      const anns = await statsOf(ann);
      assert.equal(spendIn(anns, "USD").total, 25.4);
      assert.equal(spendIn(anns, "EUR").total, 29.99);
      assert.equal(anns.mostWorn[0].wearCount, 1);
      assert.equal(anns.wishlist.count, 0);
    });
  } finally {
    if (users.length > 0) await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [users]);
    if (skus.length > 0) await db.query(`DELETE FROM sku WHERE sku_id = ANY($1::bigint[])`, [skus]);
    if (shades.length > 0) await deleteTestShades(db, shades);
    await db.query(`DELETE FROM brand WHERE name_canonical = ANY($1::text[])`, [[BRAND_A, BRAND_B]]);
    await db.end();
  }
});
