/**
 * Admin barcodes (#1023) against a live local host: coverage, a correction that scans follow and a
 * feed cannot undo, and codes several users learned.
 *
 * Makes its own brand, shades, users and store products straight in the host's Postgres (named in
 * PGDATABASE or DATABASE_URL) and removes them. Needs the host to run with
 * BARCODE_PROMOTION_MIN_USERS=3 for the two tests about sharing. The last test changes that number
 * through the Settings tab's API and puts back what was there; no other suite reads it.
 *
 * Skips when the host or the database cannot be reached, unless E2E_REQUIRE_HOST=true (CI).
 * Run: npm run test:e2e --workspace=swatchwatch-functions
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");
const { hasValidGtinCheckDigit, materializeProductBarcodes } = require("../dist/lib/barcodes");
const { mergeShadeInto } = require("../dist/lib/shade-review");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const USER = "dev:1";
const ADMIN = "dev:2";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const BRAND = `__TEST__BARCODES__${RUN_ID}`;

let db;
let unavailable = null;
let source;
const shades = [];
const sessions = [];
const people = [];
const gtins = [];

async function api(path, { method = "GET", token = ADMIN, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}
const post = (action, body, token) => api(`/barcodes-admin/${action}`, { method: "POST", body, token });
const lookup = async (gtin) => (await api(`/barcodes-admin/lookup?code=${gtin}`)).json.codes[0];

const one = async (sql, params) => (await db.query(sql, params)).rows[0];

before(async () => {
  try {
    const answer = await api("/barcodes-admin/coverage?pageSize=1");
    assert.equal(answer.status, 200, `GET /barcodes-admin/coverage answered ${answer.status}`);
    db = new Client(pgConfig());
    await db.connect();
    for (let i = 0; i < 5; i += 1) {
      people.push(Number((await one(`INSERT INTO app_user (handle) VALUES ($1) RETURNING user_id AS id`, [`${RUN_ID}-person-${i}`])).id));
    }
    source = Number(
      (await one(`INSERT INTO data_source (name, source_type, enabled) VALUES ($1, 'api', false) RETURNING data_source_id AS id`, [`Feed ${RUN_ID}`])).id
    );
  } catch (error) {
    unavailable = error.message;
  }
});

after(async () => {
  if (!db) return;
  await db.query(`DELETE FROM capture_session WHERE capture_uuid = ANY($1::uuid[])`, [sessions]);
  await db.query(`DELETE FROM admin_audit_event WHERE action LIKE 'barcode.%' AND changes->>'gtin' = ANY($1::text[])`, [gtins]);
  await db.query(`DELETE FROM user_shade_barcode WHERE gtin = ANY($1::text[])`, [gtins]);
  await db.query(`DELETE FROM external_product WHERE data_source_id = $1`, [source]);
  await db.query(`DELETE FROM sku WHERE shade_id = ANY($1::bigint[])`, [shades]);
  await deleteTestShades(db, shades);
  await db.query(`DELETE FROM brand WHERE name_canonical = $1`, [BRAND]);
  await db.query(`DELETE FROM data_source WHERE data_source_id = $1`, [source]);
  await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [people]);
  await db.end();
});

function hostTest(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(unavailable);
      t.skip(unavailable);
      return;
    }
    await run(t);
  });
}

async function promotionOn(t) {
  const { minUsers } = (await api("/barcodes-admin/candidates")).json;
  if (minUsers === 3) return true;
  const reason = `the host needs BARCODE_PROMOTION_MIN_USERS=3, it has ${minUsers}`;
  if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(reason);
  t.skip(reason);
  return false;
}

async function newShade(name, options = {}) {
  const id = await createTestShade(db, { brand: BRAND, name, ...options });
  shades.push(id);
  return id;
}

/** A valid EAN-13 of this run. */
function newGtin() {
  const body = `29${String(Date.now()).slice(-7)}${String(gtins.length).padStart(3, "0")}`;
  const gtin = [..."0123456789"].map((digit) => body + digit).find(hasValidGtinCheckDigit);
  gtins.push(gtin);
  return gtin;
}

/** What a scan of the code answers this user: the shade id, or null. */
async function scan(gtin, token = USER) {
  const started = await api("/capture/start", { method: "POST", token, body: { metadata: { source: "e2e", gtin, barcodeFormat: "ean_13" } } });
  sessions.push(started.json.captureId);
  const checked = await api(`/capture/${started.json.captureId}/check`, { method: "POST", token });
  assert.equal(checked.status, 200, JSON.stringify(checked));
  return checked.json.outcome === "matched" ? Number(checked.json.match.shadeId) : null;
}

const learn = (userId, gtin, shadeId) =>
  db.query(
    `INSERT INTO user_shade_barcode (user_id, gtin, shade_id, barcode_type) VALUES ($1, $2, $3, 'EAN_13')
     ON CONFLICT (user_id, gtin) DO UPDATE SET shade_id = EXCLUDED.shade_id`,
    [userId, gtin, shadeId]
  );

/** A store product with the code, linked to the shade, as an ingestion stores it. */
async function storeProduct(gtin, shadeId) {
  const id = Number(
    (
      await one(
        `INSERT INTO external_product (data_source_id, external_id, gtin, raw_json, normalized_json)
         VALUES ($1, $2, $2, '{}'::jsonb, '{}'::jsonb) RETURNING external_product_id AS id`,
        [source, gtin]
      )
    ).id
  );
  await db.query(`INSERT INTO shade_source_product (shade_id, external_product_id) VALUES ($1, $2)`, [shadeId, id]);
  return id;
}

/** What a feed run does with the product's code, then the admin backfill over HTTP. */
async function feedRun(gtin, shadeId, productId) {
  const ingested = await materializeProductBarcodes(db, { shadeId, dataSourceId: source, record: { externalId: gtin, gtin } });
  const backfill = await post("backfill", { afterExternalProductId: productId - 1, limit: 1, dryRun: false });
  assert.equal(backfill.status, 200, JSON.stringify(backfill));
  return { ingested, backfill: backfill.json };
}

/** Everything a correction must not change: every user's rows, and the shades themselves. */
const untouched = async () =>
  one(
    `SELECT (SELECT jsonb_agg(to_jsonb(ui) ORDER BY ui.inventory_item_id) FROM user_inventory_item ui WHERE ui.shade_id = ANY($1::bigint[])) AS inventory,
            (SELECT jsonb_agg(to_jsonb(ub) ORDER BY ub.user_id, ub.gtin) FROM user_shade_barcode ub WHERE ub.gtin = ANY($2::text[])) AS learned,
            (SELECT jsonb_agg(to_jsonb(s) ORDER BY s.shade_id) FROM shade s WHERE s.shade_id = ANY($1::bigint[])) AS shades`,
    [shades, gtins]
  );

const audit = async (gtin) =>
  (
    await db.query(
      `SELECT action, actor_user_id::int AS actor, target_user_id AS target, changes FROM admin_audit_event
       WHERE action LIKE 'barcode.%' AND changes->>'gtin' = $1 ORDER BY admin_audit_event_id`,
      [gtin]
    )
  ).rows;

/** The item with this code in a paged admin list. */
async function listed(name, gtin) {
  for (let page = 1; ; page += 1) {
    const { json } = await api(`/barcodes-admin/${name}?pageSize=100&page=${page}`);
    const found = json[name].find((item) => item.gtin === gtin);
    if (found || page * json.pageSize >= json.total) return found;
  }
}

hostTest("coverage counts a brand's polishes and codes, and only an admin reads any of it", async () => {
  const [withCode, taught] = [await newShade("Covered"), await newShade("Taught")];
  await newShade("Bare");
  await newShade("Private", { status: "user_submitted", createdByUserId: people[0] });
  const [gtin, second, learned] = [newGtin(), newGtin(), newGtin()];
  for (const code of [gtin, second]) await materializeProductBarcodes(db, { shadeId: withCode, dataSourceId: source, record: { gtin: code } });
  await learn(people[0], learned, taught);
  await learn(people[1], learned, taught);

  let brand;
  for (let page = 1; !brand; page += 1) {
    const { brands } = (await api(`/barcodes-admin/coverage?pageSize=100&page=${page}`)).json;
    assert.ok(brands.length > 0, "the brand is listed");
    const missing = brands.map((row) => row.shadesWithoutCode);
    assert.deepEqual(missing, [...missing].sort((a, b) => b - a));
    brand = brands.find((row) => row.brand === BRAND);
  }
  const { brandId, ...counts } = brand;
  assert.ok(brandId > 0);
  assert.deepEqual(counts, { brand: BRAND, shadesWithCode: 1, shadesWithoutCode: 2, sharedCodes: 2, learnedCodes: 1, learnedShades: 1 });

  const paged = (await api("/barcodes-admin/coverage?pageSize=1")).json;
  assert.equal(paged.brands.length, 1);
  assert.ok(paged.totals.brands >= 1 && paged.totals.sharedCodes >= 2);

  for (const [token, status] of [[null, 401], [USER, 403]]) {
    for (const path of ["coverage", `lookup?code=${gtin}`, "candidates", "conflicts"]) {
      assert.equal((await api(`/barcodes-admin/${path}`, { token })).status, status, path);
    }
    for (const action of ["move", "retire", "promote", "dismiss"]) {
      const body = { gtin, shadeId: taught, userCount: 2, expectedShadeId: withCode, expectedRetired: false };
      assert.equal((await post(action, body, token)).status, status, action);
    }
  }
  assert.equal(await scan(gtin), withCode);
});

hostTest("a correction is what scans answer from then on, a feed run does not undo it, and nothing of a user changes", async () => {
  const [wrong, right, mine] = [await newShade("Wrong"), await newShade("Right"), await newShade("Mine")];
  const gtin = newGtin();
  const product = await storeProduct(gtin, wrong);
  await feedRun(gtin, wrong, product);
  await db.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [people[0], wrong]);
  await learn(1, gtin, mine);
  assert.equal(await scan(gtin), wrong, "the shared code wins over the one this user learned");
  const before = await untouched();

  const seen = { gtin, expectedShadeId: wrong, expectedRetired: false };
  const privateShade = await newShade("Someone's own", { status: "user_submitted", createdByUserId: people[0] });
  const refused = await post("move", { ...seen, shadeId: privateShade });
  assert.deepEqual([refused.status, refused.json.code], [409, "shade_not_active"]);

  const moved = await post("move", { ...seen, shadeId: right });
  assert.equal(moved.status, 200, JSON.stringify(moved));
  const [{ shared }] = moved.json.codes;
  assert.deepEqual([shared.shade.shadeId, shared.source, shared.retired], [right, "admin", false]);
  assert.ok(shared.decidedAt && shared.decidedBy);
  assert.equal(await scan(gtin), right, "the next scan gives the corrected polish, also to a user who learned another");
  const stale = await post("retire", seen);
  assert.deepEqual([stale.status, stale.json.code], [409, "barcode_changed"]);

  const again = await feedRun(gtin, wrong, product);
  assert.deepEqual(again.ingested.conflicts, [{ gtin, existingShadeId: right }]);
  assert.equal(again.backfill.inserted, 0);
  assert.equal(await scan(gtin), right, "after a feed run too");

  assert.equal((await post("retire", { gtin, expectedShadeId: right, expectedRetired: false })).status, 200);
  const retiredRun = await feedRun(gtin, wrong, product);
  assert.deepEqual(retiredRun.ingested.conflicts, [{ gtin, existingShadeId: right, retired: true }]);
  assert.equal(retiredRun.backfill.inserted, 0);
  assert.equal(await scan(gtin), mine, "a retired code leaves the user's own");
  assert.equal(await scan(gtin, ADMIN), null, "and answers nobody else, not even from the store product");

  assert.equal((await post("move", { gtin, shadeId: right, expectedShadeId: right, expectedRetired: true })).status, 200);
  assert.equal(await scan(gtin, ADMIN), right, "back in service");

  shades.splice(shades.indexOf(privateShade), 1);
  assert.deepEqual(await untouched(), before);
  shades.push(privateShade);
  const trail = await audit(gtin);
  assert.deepEqual(trail.map((event) => [event.action, event.actor, event.target]), [
    ["barcode.move", 2, null],
    ["barcode.retire", 2, null],
    ["barcode.move", 2, null],
  ]);
  assert.deepEqual(trail[0].changes.shadeId, { from: wrong, to: right });
  assert.deepEqual(trail[0].changes.polish, { from: `${BRAND} Wrong`, to: `${BRAND} Right` });
  assert.deepEqual(trail[1].changes.shadeId, { from: right, to: null });
});

hostTest("a correction that waited for another admin's move is told the code changed", async () => {
  const [from, first, second] = [await newShade("Contested"), await newShade("First move"), await newShade("Second move")];
  const gtin = newGtin();
  for (const shadeId of [first, from]) await materializeProductBarcodes(db, { shadeId, dataSourceId: source, record: { gtin: shadeId === from ? gtin : newGtin() } });
  await db.query("BEGIN");
  await db.query(`UPDATE barcode SET sku_id = (SELECT sku_id FROM sku WHERE shade_id = $2) WHERE gtin = $1`, [gtin, first]);
  const waiting = post("move", { gtin, expectedShadeId: from, expectedRetired: false, shadeId: second });
  const other = new Client(pgConfig());
  await other.connect();
  try {
    let blocked = 0;
    for (let i = 0; i < 100 && !blocked; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      blocked = (await other.query(`SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`, [db.processID])).rowCount;
    }
    assert.ok(blocked, "the second move waits for the first");
  } finally {
    await db.query("COMMIT");
    await other.end();
  }
  const answer = await waiting;
  assert.deepEqual([answer.status, answer.json.code], [409, "barcode_changed"]);
  assert.equal((await lookup(gtin)).shared.shade.shadeId, first);
});

hostTest("when a polish is merged into another, its corrected and its retired codes go with it", async () => {
  const [store, copy, survivor] = [await newShade("Store's guess"), await newShade("Copy"), await newShade("Survivor")];
  const [corrected, retired] = [newGtin(), newGtin()];
  const product = await storeProduct(corrected, store);
  await feedRun(corrected, store, product);
  await materializeProductBarcodes(db, { shadeId: copy, dataSourceId: source, record: { gtin: retired } });
  assert.equal((await post("move", { gtin: corrected, expectedShadeId: store, expectedRetired: false, shadeId: copy })).status, 200);
  assert.equal((await post("retire", { gtin: retired, expectedShadeId: copy, expectedRetired: false })).status, 200);

  await db.query("BEGIN");
  try {
    await mergeShadeInto(db, { sourceShadeId: copy, targetShadeId: survivor, adminUserId: 2, sourceKind: "catalog", keepNameAsAlias: false });
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
  assert.equal(await scan(corrected), survivor);
  assert.equal(await scan(retired), null);
  const kept = (await lookup(retired)).shared;
  assert.deepEqual([kept.shade.shadeId, kept.retired], [survivor, true]);
  await feedRun(corrected, store, product);
  assert.equal(await scan(corrected), survivor, "a feed run still does not undo it");
});

hostTest("a code three users learned for one polish can be shared, and the answers never say who they are", async (t) => {
  if (!(await promotionOn(t))) return;
  const shade = await newShade("Agreed");
  const gtin = newGtin();
  await learn(people[0], gtin, shade);
  await learn(people[1], gtin, shade);
  assert.equal(await listed("candidates", gtin), undefined, "two users are not enough");
  await learn(people[2], gtin, shade);
  const candidate = await listed("candidates", gtin);
  assert.deepEqual(candidate, {
    gtin,
    checkDigitValid: true,
    shade: { shadeId: shade, brand: BRAND, name: "Agreed", active: true },
    userCount: 3,
    retiredAt: null,
  });
  assert.equal(await scan(gtin), null, "nothing is shared by itself");

  const body = { gtin, shadeId: shade, userCount: 3 };
  assert.equal((await post("dismiss", body)).status, 200);
  assert.equal(await listed("candidates", gtin), undefined, "dismissed");
  assert.equal((await post("promote", body)).json.code, "candidate_changed");
  await learn(people[3], gtin, shade);
  assert.equal((await listed("candidates", gtin))?.userCount, 4, "offered again once the count changed");

  const shared = await post("promote", { ...body, userCount: 4 });
  assert.equal(shared.status, 200, JSON.stringify(shared));
  assert.equal(shared.json.codes[0].shared.source, "learned");
  assert.equal(await scan(gtin), shade, "now it answers everyone");
  assert.equal(await listed("candidates", gtin), undefined);
  const trail = await audit(gtin);
  assert.deepEqual(trail.map((event) => event.action), ["barcode.dismiss", "barcode.promote"]);
  const said = JSON.stringify([candidate, shared.json, trail.map((event) => event.changes)]);
  assert.ok(!said.includes("-person-"), said);
  for (const text of [`"userId"`, `"user_id"`]) assert.ok(!said.includes(text), said);
});

hostTest("a code that stands for two polishes is a conflict, never a candidate, and a private polish has no name there", async (t) => {
  if (!(await promotionOn(t))) return;
  const [first, second] = [await newShade("First"), await newShade("Second")];
  const hidden = await newShade("Hidden name", { status: "user_submitted", createdByUserId: people[3] });
  const gtin = newGtin();
  for (const person of people.slice(0, 3)) await learn(person, gtin, first);
  assert.ok(await listed("candidates", gtin));
  await learn(people[3], gtin, hidden);
  assert.equal(await listed("candidates", gtin), undefined, "one user who disagrees is enough");
  let conflict = await listed("conflicts", gtin);
  assert.equal(conflict.shared, null);
  assert.deepEqual(conflict.learned.map(({ shade, userCount }) => [shade?.shadeId ?? null, userCount]), [[first, 3], [null, 1]]);
  assert.ok(!JSON.stringify([conflict, await lookup(gtin)]).includes("Hidden name"));

  // Shared for another polish than the one users learned.
  await db.query(`DELETE FROM user_shade_barcode WHERE gtin = $1 AND user_id = $2`, [gtin, people[3]]);
  await materializeProductBarcodes(db, { shadeId: second, dataSourceId: source, record: { gtin } });
  assert.equal(await listed("candidates", gtin), undefined);
  conflict = await listed("conflicts", gtin);
  assert.equal(conflict.shared.shadeId, second);
  assert.deepEqual(conflict.learned.map(({ shade, userCount }) => [shade.shadeId, userCount]), [[first, 3]]);
});

hostTest("the number set on the Settings tab applies at once, 0 switches sharing off, and the change is recorded", async () => {
  const KEY = "BARCODE_PROMOTION_MIN_USERS";
  const path = `/settings-admin/${KEY}`;
  const put = (value, token) => api(path, { method: "PUT", body: { value }, token });
  const setting = async () => (await api("/settings-admin")).json.settings.find(({ key }) => key === KEY);
  const minUsers = async () => (await api("/barcodes-admin/candidates")).json.minUsers;
  const original = await setting();
  const offered = await minUsers();
  const lastEvent = (await one(`SELECT COALESCE(max(admin_audit_event_id), 0) AS id FROM admin_audit_event`)).id;
  const events = `action LIKE 'setting.%' AND changes->>'setting' = $1 AND admin_audit_event_id > $2`;
  try {
    for (const [token, status] of [[null, 401], [USER, 403]]) assert.equal((await put("2", token)).status, status);
    for (const value of ["1", "-1", "2.5", "1001", "many"]) assert.equal((await put(value)).status, 400, value);
    assert.equal(await minUsers(), offered, "a refused change changes nothing");

    assert.equal((await put("7")).status, 200);
    assert.equal(await minUsers(), 7);
    const share = async () => (await post("promote", { gtin: newGtin(), shadeId: 1, userCount: 9 })).json.code;
    assert.equal(await share(), "candidate_changed", "on, but nobody learned this code");
    // Switched off past the API, so the host has not loaded it: sharing reads the stored number itself.
    await db.query(`UPDATE app_settings SET setting_value = '"0"'::jsonb WHERE setting_key = $1`, [`runtime:${KEY}`]);
    assert.equal(await share(), "promotion_off");
    await db.query(`UPDATE app_settings SET setting_value = '"7"'::jsonb WHERE setting_key = $1`, [`runtime:${KEY}`]);
    assert.equal((await put("0")).status, 200);
    assert.equal(await minUsers(), null);
    assert.equal(await share(), "promotion_off");

    const { rows } = await db.query(
      `SELECT actor_user_id::int AS actor, action, changes->'value'->>'to' AS value FROM admin_audit_event WHERE ${events} ORDER BY admin_audit_event_id`,
      [KEY, lastEvent]
    );
    assert.deepEqual(rows, ["7", "0"].map((value) => ({ actor: 2, action: "setting.override", value })));
  } finally {
    if (original.overrideValue === null) await api(path, { method: "DELETE" });
    else await put(original.overrideValue);
    await db.query(`DELETE FROM admin_audit_event WHERE ${events}`, [KEY, lastEvent]);
  }
  assert.equal(await minUsers(), offered);
});
