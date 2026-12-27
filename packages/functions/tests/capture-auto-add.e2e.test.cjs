/**
 * Inventory mode's add without a tap and its undo (#533) against a live local host:
 * `POST` / `DELETE /api/capture/{captureId}/auto-add`.
 *
 * Turns the feature `inventoryMode` on in the shared `feature_flag` table and puts back what it found.
 * Makes its own shades straight in the host's Postgres (PG* / DATABASE_URL, missing values filled
 * from local.settings.json) and removes them.
 *
 * Skips when the host or the database cannot be reached, unless E2E_REQUIRE_HOST=true (CI).
 * Run: npm run test:e2e --workspace=swatchwatch-functions
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const USER = "dev:1";
const ADMIN = "dev:2";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let db;
let unavailable = null;
let original = null;
const shades = [];
const sessions = [];

async function api(path, { method = "GET", token = USER, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, json: await response.json().catch(() => null) };
}

const setFeature = (body) => api("/feature-flags-admin/inventoryMode", { method: "PUT", token: ADMIN, body });

before(async () => {
  try {
    const listed = await api("/feature-flags-admin", { token: ADMIN });
    assert.equal(listed.status, 200, `GET /feature-flags-admin answered ${listed.status}`);
    original = listed.json.features.find((feature) => feature.name === "inventoryMode");
    assert.ok(original, "the host does not know inventoryMode");
    assert.equal(original.forcedOn, false, "FEATURE_INVENTORY_MODE_ENABLED forces it on");
    db = new Client(pgConfig());
    await db.connect();
    assert.equal((await setFeature({ enabled: true, audience: "everyone" })).status, 200);
  } catch (error) {
    unavailable = error.message;
  }
});

after(async () => {
  if (original) {
    await setFeature({
      enabled: original.enabled,
      audience: original.audience,
      userIds: original.users.map((user) => user.userId),
    });
  }
  if (!db) return;
  await db.query(`DELETE FROM user_inventory_item WHERE shade_id = ANY($1::bigint[])`, [shades]).catch(() => {});
  await db.query(`DELETE FROM capture_session WHERE capture_uuid = ANY($1::uuid[])`, [sessions]).catch(() => {});
  await deleteTestShades(db, shades).catch(() => {});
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

async function newShade(name) {
  const id = await createTestShade(db, { brand: "__TEST__AUTOADD__", name: `${name} ${RUN_ID}` });
  shades.push(id);
  return String(id);
}

async function newScan(token = USER) {
  const started = await api("/capture/start", { method: "POST", token, body: { metadata: { source: "e2e" } } });
  assert.ok(started.json?.captureId, JSON.stringify(started));
  sessions.push(started.json.captureId);
  return started.json.captureId;
}

const autoAdd = (captureId, shadeId, token) =>
  api(`/capture/${captureId}/auto-add`, { method: "POST", token, body: { shadeId } });
const undo = (captureId, token) => api(`/capture/${captureId}/auto-add`, { method: "DELETE", token });
const save = (shadeId, body) => api(`/polishes/${shadeId}`, { method: "PUT", body });

const row = async (shadeId, userId = 1) =>
  (
    await db.query(`SELECT status, quantity, rating FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [
      userId,
      shadeId,
    ])
  ).rows[0] ?? null;

const session = async (captureId) =>
  (
    await db.query(
      `SELECT outcome, auto_added_at IS NOT NULL AS added, auto_add_undone_at IS NOT NULL AS undone
       FROM capture_session WHERE capture_uuid = $1::uuid`,
      [captureId]
    )
  ).rows[0];

hostTest("one scan adds one bottle however often it is asked, and the undo takes the row away", async () => {
  const shadeId = await newShade("Once");
  const captureId = await newScan();
  const answers = await Promise.all(Array.from({ length: 6 }, () => autoAdd(captureId, shadeId)));
  assert.deepEqual(answers.map((a) => [a.status, a.json.result]), Array(6).fill([200, "added"]), JSON.stringify(answers));
  assert.deepEqual(await row(shadeId), { status: "owned", quantity: 1, rating: null });
  assert.deepEqual(await session(captureId), { outcome: "added", added: true, undone: false });
  // The list and its cache show it.
  assert.equal((await api(`/polishes/${shadeId}`)).json.status, "owned");

  const taken = await Promise.all([undo(captureId), undo(captureId)]);
  assert.deepEqual(taken.map((a) => a.json.result), ["removed", "removed"]);
  assert.equal(await row(shadeId), null);
  assert.equal((await api(`/polishes/${shadeId}`)).json.inventoryItemId ?? null, null);
  assert.deepEqual(await session(captureId), { outcome: "added", added: true, undone: true });

  // A lost request that arrives after the undo does not bring the bottle back.
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "undone");
  assert.equal(await row(shadeId), null);
});

hostTest("an undo that overtakes its add refuses it", async () => {
  const shadeId = await newShade("Overtaken");
  const captureId = await newScan();
  assert.equal((await undo(captureId)).json.result, "nothing");
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "undone");
  assert.equal(await row(shadeId), null);
});

hostTest("a polish that is on the list in any way is left exactly as it is", async () => {
  for (const [status, quantity] of [["owned", 3], ["wishlist", 0], ["archived", 0], ["destash", 1]]) {
    const shadeId = await newShade(status);
    assert.equal((await save(shadeId, { status, quantity })).status, 200);
    const captureId = await newScan();
    const answer = await autoAdd(captureId, shadeId);
    assert.deepEqual(answer.json, { captureId, result: "exists", status, quantity });
    assert.deepEqual(await row(shadeId), { status, quantity, rating: null });
    assert.equal((await session(captureId)).added, false);
    assert.equal((await undo(captureId)).json.result, "nothing");
    assert.deepEqual(await row(shadeId), { status, quantity, rating: null });
  }
});

hostTest("the undo keeps a bottle counted since, and a polish the user has changed", async () => {
  const counted = await newShade("Counted");
  const first = await newScan();
  await autoAdd(first, counted);
  await save(counted, { status: "owned", quantity: 2 });
  assert.deepEqual((await undo(first)).json, { captureId: first, result: "one_less", quantity: 1 });
  assert.deepEqual((await undo(first)).json, { captureId: first, result: "one_less", quantity: 1 }, "a repeat takes no more");
  assert.equal((await row(counted)).quantity, 1);

  const rated = await newShade("Rated");
  const second = await newScan();
  await autoAdd(second, rated);
  await save(rated, { rating: 5 });
  assert.equal((await undo(second)).json.result, "kept");
  assert.deepEqual(await row(rated), { status: "owned", quantity: 1, rating: 5 });
  assert.equal((await session(second)).undone, false);
});

hostTest("a scan saved by a tap is not saved again, and not undone", async () => {
  const shadeId = await newShade("Tapped");
  const captureId = await newScan();
  await save(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "exists");
  assert.equal((await undo(captureId)).json.result, "nothing");
  assert.equal((await row(shadeId)).quantity, 1);
});

hostTest("another person's scan is not found, and nothing changes for either", async () => {
  const shadeId = await newShade("Foreign");
  const captureId = await newScan();
  assert.equal((await autoAdd(captureId, shadeId, ADMIN)).status, 404);
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "added");
  assert.equal((await undo(captureId, ADMIN)).status, 404);
  assert.equal((await row(shadeId)).quantity, 1);
  assert.equal(await row(shadeId, 2), null);
});

hostTest("bad requests change nothing", async () => {
  const captureId = await newScan();
  assert.equal((await autoAdd("not-a-uuid", "1")).status, 400);
  assert.equal((await autoAdd(captureId, "abc")).status, 400);
  assert.equal((await autoAdd(captureId, "999999999999")).status, 404);
  assert.equal((await session(captureId)).outcome, null);
});

hostTest("with the feature off nothing is added, and an earlier add can still be undone", async () => {
  const shadeId = await newShade("Off");
  const before = await newScan();
  await autoAdd(before, shadeId);
  assert.equal((await setFeature({ enabled: false })).status, 200);
  try {
    const refused = await newShade("Refused");
    assert.equal((await autoAdd(await newScan(), refused)).status, 403);
    assert.equal(await row(refused), null);
    assert.equal((await undo(before)).json.result, "removed");
    // Limited to one person, it is off for everyone else.
    await setFeature({ enabled: true, audience: "users", userIds: [2] });
    assert.equal((await autoAdd(await newScan(), refused)).status, 403);
  } finally {
    await setFeature({ enabled: true, audience: "everyone" });
  }
});
