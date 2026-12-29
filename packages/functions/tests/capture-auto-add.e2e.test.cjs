/**
 * Inventory mode's add without a tap and its undo (#533) against a live local host:
 * `POST` / `DELETE /api/capture/{captureId}/auto-add`, and `POST /api/capture/{captureId}/take-back`
 * for the saves of its review pass. A scan matches by a catalog barcode, so no model is asked.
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
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades, linkCatalogBarcode } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const USER = "dev:1";
const ADMIN = "dev:2";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

let db;
let unavailable = null;
let original = null;
const shades = [];
const sessions = [];
const places = [];
const gtins = new Map();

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
  await db.query(`DELETE FROM storage_place WHERE storage_place_id = ANY($1::bigint[])`, [places]).catch(() => {});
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
  gtins.set(String(id), nextGtin());
  await linkCatalogBarcode(db, id, gtins.get(String(id)));
  return String(id);
}

/** A valid EAN-13 nobody else uses. */
function nextGtin() {
  const digits = `28${String(Date.now()).slice(-7)}${String(gtins.size).padStart(3, "0")}`;
  const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

/** A session; with a shade, one whose check matched it by its barcode. */
async function newScan(shadeId) {
  const gtin = shadeId && gtins.get(shadeId);
  const metadata = { source: "e2e", ...(gtin ? { gtin, barcodeFormat: "ean_13" } : {}) };
  const started = await api("/capture/start", { method: "POST", body: { metadata } });
  const captureId = started.json?.captureId;
  assert.ok(captureId, JSON.stringify(started));
  sessions.push(captureId);
  const checked = await api(`/capture/${captureId}/check`, { method: "POST" });
  assert.equal(checked.json?.match?.shadeId, shadeId, JSON.stringify(checked));
  return captureId;
}

const autoAdd = (captureId, shadeId, token) =>
  api(`/capture/${captureId}/auto-add`, { method: "POST", token, body: { shadeId } });
const undo = (captureId, token) => api(`/capture/${captureId}/auto-add`, { method: "DELETE", token });
const takeBack = (captureId, saveId, token) =>
  api(`/capture/${captureId}/take-back`, { method: "POST", token, body: { saveId } });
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
  const captureId = await newScan(shadeId);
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

hostTest("the bottle goes in the place of the run (#1117), and the undo is as exact as without one", async () => {
  const place = async (name) => {
    const made = await api("/storage-places", { method: "POST", body: { name: `${name} ${RUN_ID}`.slice(0, 40) } });
    assert.equal(made.status, 201, JSON.stringify(made));
    places.push(made.json.place.id);
    return made.json.place.id;
  };
  const [bin, box] = [await place("Bin"), await place("Box")];
  const add = (captureId, shadeId, storagePlaceId) =>
    api(`/capture/${captureId}/auto-add`, { method: "POST", body: { shadeId, storagePlaceId } });
  const livesIn = async (shadeId) => (await api(`/polishes/${shadeId}`)).json.storagePlace?.id ?? null;

  const shadeId = await newShade("Placed");
  const captureId = await newScan(shadeId);
  // Somebody else's place, or one that is gone: nothing is added, and the scan can still be.
  const refused = await add(captureId, shadeId, "999999999");
  assert.deepEqual([refused.status, refused.json.code, await row(shadeId)], [404, "place_not_found", null]);
  assert.equal((await add(captureId, shadeId, bin)).json.result, "added");
  assert.equal(await livesIn(shadeId), bin);
  assert.equal((await undo(captureId)).json.result, "removed");
  assert.equal(await row(shadeId), null);

  // Scanned again later in another bin: it stays where it is.
  const owned = await newShade("Stays");
  await add(await newScan(owned), owned, bin);
  assert.equal((await add(await newScan(owned), owned, box)).json.result, "exists");
  assert.equal(await livesIn(owned), bin);

  // Moved by hand: the user's own change now, so the undo keeps it.
  const moved = await newShade("Moved");
  const movedScan = await newScan(moved);
  await add(movedScan, moved, bin);
  const assigned = await api("/storage-places/assign", { method: "PUT", body: { shadeIds: [moved], storagePlaceId: box } });
  assert.equal(assigned.json.moved, 1);
  assert.equal((await undo(movedScan)).json.result, "kept");
  assert.equal(await livesIn(moved), box);
});

hostTest("an undo that overtakes its add refuses it, and counts as no wrong add", async () => {
  const shadeId = await newShade("Overtaken");
  const captureId = await newScan(shadeId);
  assert.equal((await undo(captureId)).json.result, "nothing");
  const late = await autoAdd(captureId, shadeId);
  assert.deepEqual([late.status, late.json.code], [409, "no_confident_match"]);
  assert.equal(await row(shadeId), null);
  assert.deepEqual(await session(captureId), { outcome: null, added: false, undone: false });
});

hostTest("only the shade the check matched with confidence is added", async () => {
  const matched = await newShade("Matched");
  const other = await newShade("Other");
  const refused = async (captureId, shadeId) => {
    const answer = await autoAdd(captureId, shadeId);
    assert.deepEqual([answer.status, answer.json.code], [409, "no_confident_match"]);
    assert.equal(await row(shadeId), null);
  };
  const captureId = await newScan(matched);
  await refused(captureId, other);

  // Never checked.
  const unchecked = await api("/capture/start", { method: "POST", body: { metadata: { gtin: gtins.get(other) } } });
  sessions.push(unchecked.json.captureId);
  await refused(unchecked.json.captureId, other);
  // Checked, and nothing matched.
  await refused(await newScan(), other);
  // A pick list: one name, two brands, and no brand read.
  const name = `Twin Zinnia Quartz ${RUN_ID}`;
  for (const brand of ["__TEST__AUTOADD__", "__TEST__AUTOADD2__"]) {
    shades.push(await createTestShade(db, { brand, name }));
  }
  const pick = await api("/capture/start", { method: "POST", body: { metadata: { shadeName: name } } });
  sessions.push(pick.json.captureId);
  const verdict = (await api(`/capture/${pick.json.captureId}/check`, { method: "POST" })).json;
  assert.equal(verdict.outcome, "needs_question", JSON.stringify(verdict));
  await refused(pick.json.captureId, String(shades.at(-1)));

  assert.equal((await autoAdd(captureId, matched)).json.result, "added");
  await refused(captureId, other);
});

hostTest("a shade that was excluded, merged or made an accessory since the check is not added", async () => {
  const target = await newShade("Target");
  for (const change of ["status = 'excluded'", "product_category = 'accessory'", `merged_into_shade_id = ${target}`]) {
    const shadeId = await newShade("Hidden");
    const captureId = await newScan(shadeId);
    await db.query(`UPDATE shade SET ${change} WHERE shade_id = $1`, [shadeId]);
    const answer = await autoAdd(captureId, shadeId);
    assert.deepEqual([answer.status, answer.json.code], [409, "shade_not_addable"], change);
    assert.equal(await row(shadeId), null);
    await db.query(`UPDATE shade SET merged_into_shade_id = NULL WHERE shade_id = $1`, [shadeId]);
  }
});

hostTest("a polish that is on the list in any way is left exactly as it is", async () => {
  for (const [status, quantity] of [["owned", 3], ["wishlist", 0], ["archived", 0], ["destash", 1]]) {
    const shadeId = await newShade(status);
    const captureId = await newScan(shadeId);
    assert.equal((await save(shadeId, { status, quantity })).status, 200);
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
  const first = await newScan(counted);
  await autoAdd(first, counted);
  await save(counted, { status: "owned", quantity: 2 });
  assert.deepEqual((await undo(first)).json, { captureId: first, result: "one_less", quantity: 1 });
  assert.deepEqual((await undo(first)).json, { captureId: first, result: "one_less", quantity: 1 }, "a repeat takes no more");
  assert.equal((await row(counted)).quantity, 1);

  const rated = await newShade("Rated");
  const second = await newScan(rated);
  await autoAdd(second, rated);
  await save(rated, { rating: 5 });
  assert.equal((await undo(second)).json.result, "kept");
  assert.deepEqual(await row(rated), { status: "owned", quantity: 1, rating: 5 });
  assert.equal((await session(second)).undone, false);

  // Removed and added again by hand: a row of the user's own.
  const again = await newShade("Again");
  const third = await newScan(again);
  await autoAdd(third, again);
  assert.equal((await api(`/polishes/${again}`, { method: "DELETE" })).status, 200);
  await save(again, { status: "owned", quantity: 1 });
  assert.equal((await undo(third)).json.result, "kept");
  assert.equal((await row(again)).quantity, 1);
  assert.equal((await session(third)).undone, false);
});

hostTest("the undo sees a nail photo that is attached while it waits", async () => {
  const shadeId = await newShade("Photo");
  const captureId = await newScan(shadeId);
  await autoAdd(captureId, shadeId);
  const other = new Client(pgConfig());
  await other.connect();
  let imageId;
  try {
    // As the photo's save does: lock the row, then link the photo.
    await other.query("BEGIN");
    const { rows } = await other.query(
      `SELECT inventory_item_id AS id FROM user_inventory_item WHERE user_id = 1 AND shade_id = $1 FOR UPDATE`,
      [shadeId]
    );
    const undoing = undo(captureId);
    const { rows: pid } = await other.query("SELECT pg_backend_pid() AS pid");
    const waiting = `SELECT 1 FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))`;
    for (let i = 0; i < 500 && (await db.query(waiting, [pid[0].pid])).rows.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const image = await other.query(
      `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', 1, 'https://test.invalid/nail') RETURNING image_id AS id`
    );
    imageId = image.rows[0].id;
    await other.query(`INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`, [rows[0].id, imageId]);
    await other.query("COMMIT");
    assert.equal((await undoing).json.result, "kept");
    assert.equal((await row(shadeId)).quantity, 1);
  } finally {
    await other.end();
    await db.query(`DELETE FROM image_asset WHERE image_id = $1`, [imageId]);
  }
});

hostTest("a scan saved by a tap is not saved again, and not undone", async () => {
  const shadeId = await newShade("Tapped");
  const captureId = await newScan(shadeId);
  await save(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "exists");
  assert.equal((await undo(captureId)).json.result, "nothing");
  assert.equal((await row(shadeId)).quantity, 1);
});

hostTest("another person's scan is not found, and nothing changes for either", async () => {
  const shadeId = await newShade("Foreign");
  const captureId = await newScan(shadeId);
  assert.equal((await autoAdd(captureId, shadeId, ADMIN)).status, 404);
  assert.equal((await autoAdd(captureId, shadeId)).json.result, "added");
  assert.equal((await undo(captureId, ADMIN)).status, 404);
  assert.equal((await takeBack(captureId, randomUUID(), ADMIN)).status, 404);
  assert.equal((await row(shadeId)).quantity, 1);
  assert.equal(await row(shadeId, 2), null);
});

hostTest("a save of the review counts once, and is taken back exactly", async () => {
  for (const [name, before, set] of [
    ["New", null, { status: "owned", quantity: 1 }],
    ["More", { status: "owned", quantity: 3 }, { status: "owned", addBottle: true }],
    ["Destash", { status: "destash", quantity: 3 }, { status: "owned", addBottle: true }],
    // These hold no bottles, whatever count they kept (#1017).
    ["Wanted", { status: "wishlist", quantity: 2 }, { status: "owned", addBottle: true }],
    ["Gone", { status: "archived", quantity: 2 }, { status: "owned", addBottle: true }],
    ["Bought", { status: "wishlist", quantity: 0 }, { status: "owned" }],
    ["Wished", null, { status: "wishlist" }],
  ]) {
    const shadeId = await newShade(name);
    if (before) await save(shadeId, before);
    const captureId = await newScan(shadeId);
    const saveId = randomUUID();
    const answers = await Promise.all([1, 2, 3].map(() => save(shadeId, { ...set, captureId, saveId })));
    assert.deepEqual(answers.map((a) => a.status), [200, 200, 200], JSON.stringify(answers));
    const held = ["owned", "destash"].includes(before?.status) ? before.quantity : 0;
    const quantity = set.status === "wishlist" ? 0 : held + 1;
    assert.deepEqual(await row(shadeId), { status: set.status, quantity, rating: null }, `${name}: three times the same save`);

    assert.equal((await takeBack(captureId, saveId)).json.result, "restored", name);
    assert.deepEqual(await row(shadeId), before && { ...before, rating: null }, name);
    assert.equal((await session(captureId)).outcome, "dismissed");
    // The lost request arrives after all.
    const late = await save(shadeId, { ...set, captureId, saveId });
    assert.deepEqual([late.status, late.json.code], [409, "save_taken_back"]);
    assert.deepEqual(await row(shadeId), before && { ...before, rating: null }, name);
    // Another answer to the same bottle is a save of its own.
    assert.equal((await save(shadeId, { status: "owned", quantity: 5, captureId, saveId: randomUUID() })).status, 200);
    assert.equal((await row(shadeId)).quantity, 5);
  }
});

hostTest("taking a save back never touches what the user did some other way", async () => {
  // The save never arrived, and the polish was added from the catalog meanwhile, exactly as it would have been.
  const elsewhere = await newShade("Elsewhere");
  const first = await newScan(elsewhere);
  await save(elsewhere, { status: "owned", quantity: 1 });
  assert.equal((await takeBack(first, randomUUID())).json.result, "nothing");
  assert.equal((await row(elsewhere)).quantity, 1);

  // It arrived, and the polish was rated, noted, tagged or priced since.
  for (const change of [{ rating: 4 }, { notes: "mine" }, { tags: ["fall"] }, { purchasePrice: 9.5 }]) {
    const shadeId = await newShade("Changed");
    const captureId = await newScan(shadeId);
    const saveId = randomUUID();
    await save(shadeId, { status: "owned", quantity: 1, captureId, saveId });
    const changed = await save(shadeId, change);
    assert.equal(changed.status, 200, JSON.stringify(changed));
    assert.equal((await takeBack(captureId, saveId)).json.result, "kept", JSON.stringify(change));
    assert.equal((await row(shadeId)).quantity, 1);
  }
});

hostTest("bad requests change nothing", async () => {
  const captureId = await newScan();
  assert.equal((await autoAdd("not-a-uuid", "1")).status, 400);
  assert.equal((await autoAdd(captureId, "abc")).status, 400);
  assert.equal((await autoAdd(captureId, "999999999999")).status, 409);
  assert.equal((await takeBack(captureId, "nope")).status, 400);
  const shadeId = await newShade("Bad");
  assert.equal((await save(shadeId, { status: "owned", saveId: randomUUID() })).status, 400, "a save is named within its scan");
  assert.equal((await save(shadeId, { status: "owned", captureId, saveId: "nope" })).status, 400);
  assert.equal(await row(shadeId), null);
  assert.equal((await session(captureId)).outcome, null);
});

hostTest("with the feature off nothing is added, and an earlier add can still be undone", async () => {
  const shadeId = await newShade("Off");
  const refused = await newShade("Refused");
  const before = await newScan(shadeId);
  const matched = await newScan(refused);
  await autoAdd(before, shadeId);
  assert.equal((await setFeature({ enabled: false })).status, 200);
  try {
    assert.equal((await autoAdd(matched, refused)).status, 403);
    // A repeat of an add from before still gets its answer.
    assert.equal((await autoAdd(before, shadeId)).json.result, "added");
    assert.equal(await row(refused), null);
    assert.equal((await undo(before)).json.result, "removed");
    // Limited to one person, it is off for everyone else.
    await setFeature({ enabled: true, audience: "users", userIds: [2] });
    assert.equal((await autoAdd(matched, refused)).status, 403);
  } finally {
    await setFeature({ enabled: true, audience: "everyone" });
  }
});
