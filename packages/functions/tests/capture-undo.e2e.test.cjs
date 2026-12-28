/**
 * Undo of the save a Rapid Add scan made (`lib/capture-undo.ts`), on a real Postgres through the
 * compiled handlers, like `capture-overlap.e2e.test.cjs`. Uses users and shades of its own.
 *
 * Skipped when the database cannot be reached; with E2E_REQUIRE_HOST=true (CI) it fails instead.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const Module = require("node:module");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades, linkCatalogBarcode } = require("./helpers/catalog-barcode.cjs");

const BRAND = "__TEST__UNDO__";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const GTIN = "4006381333931";
const routes = {};
const originalLoad = Module._load;
const users = {};
const shades = [];
let db;
let closePool = async () => {};
let unavailable = null;
let sequence = 0;

before(async () => {
  db = new Client(pgConfig());
  db.on("error", () => {});
  try {
    await db.connect();
  } catch (error) {
    unavailable = `cannot reach Postgres (${error.message}); set PG* or DATABASE_URL`;
    return;
  }
  Object.assign(process.env, {
    PGHOST: db.host,
    PGPORT: String(db.port),
    PGDATABASE: db.database,
    PGUSER: db.user,
    ...(db.password ? { PGPASSWORD: db.password } : {}),
    AUTH_DEV_BYPASS: "true",
  });
  for (const name of ["REDIS_URL", "REDIS_KEY", "AZURE_STORAGE_CONNECTION"]) delete process.env[name];
  Module._load = function (request, ...rest) {
    if (request !== "@azure/functions") return originalLoad.call(this, request, ...rest);
    return {
      app: { http: (name, options) => (routes[name] = options), storageQueue: () => {}, timer: () => {} },
      output: { storageQueue: (options) => options },
    };
  };
  require("../dist/functions/capture");
  require("../dist/functions/capture-undo");
  require("../dist/functions/capture-auto-add");
  require("../dist/functions/polishes");
  ({ closePool } = require("../dist/lib/db"));
  Module._load = originalLoad;
  for (const name of ["owner", "other"]) {
    const { rows } = await db.query(`INSERT INTO app_user (external_id) VALUES ($1) RETURNING user_id AS id`, [`undo-${name}-${RUN_ID}`]);
    users[name] = Number(rows[0].id);
  }
});

after(async () => {
  Module._load = originalLoad;
  if (!unavailable) {
    const ids = Object.values(users);
    const own = await db.query(`SELECT shade_id AS id FROM shade WHERE created_by_user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM capture_session WHERE user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [ids]);
    await deleteTestShades(db, [...shades, ...own.rows.map((row) => Number(row.id))]);
    await closePool();
  }
  await db.end().catch(() => {});
});

function dbTest(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(unavailable);
      t.skip(unavailable);
      return;
    }
    await run(t);
  });
}

async function call(route, { user = "owner", method = "POST", params = {}, body, headers = {} } = {}) {
  const response = await routes[route].handler(
    {
      method,
      url: "http://localhost:7071/api/x",
      headers: { get: (name) => (name.toLowerCase() === "authorization" ? `Bearer dev:${users[user]}` : (headers[name] ?? null)) },
      params,
      json: async () => body,
      text: async () => JSON.stringify(body ?? null),
    },
    { log: () => {}, warn: () => {}, error: () => {}, extraOutputs: { set: () => {}, get: () => undefined } }
  );
  return { status: response.status, body: response.jsonBody };
}

const shadeName = () => `Undo ${RUN_ID} ${++sequence}`;
async function catalogShade() {
  const id = Number(await createTestShade(db, { brand: BRAND, name: shadeName() }));
  shades.push(id);
  return id;
}
async function startScan(user = "owner", metadata = {}) {
  const started = await call("capture-start", { user, body: { metadata } });
  assert.equal(started.status, 201);
  return started.body.captureId;
}
const put = (shadeId, body, user) => call("polishes-mutate", { user, method: "PUT", params: { id: String(shadeId) }, body });
const undo = (captureId, user) => call("capture-undo", { user, params: { captureId } });
async function row(shadeId, user = "owner") {
  const { rows } = await db.query(
    `SELECT status, quantity FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`,
    [users[user], shadeId]
  );
  return rows[0] ?? null;
}

dbTest("a first Add is taken back once, and a repeat changes nothing", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  assert.equal((await put(shadeId, { status: "owned", quantity: 1, captureId })).status, 200);
  const [first, second] = await Promise.all([undo(captureId), undo(captureId)]);
  for (const answer of [first, second, await undo(captureId)]) {
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.deepEqual(answer.body, { captureId, shadeId: String(shadeId), restored: null, shadeDeleted: false });
  }
  assert.equal(await row(shadeId), null);
  const { rows } = await db.query(`SELECT 1 FROM shade WHERE shade_id = $1`, [shadeId]);
  assert.equal(rows.length, 1, "a catalog shade stays");
});

/** A scan of a barcode the catalog has, saved by the old one-step finalize. */
async function finalizedScan(shadeId) {
  sequence += 1;
  const body = `2${String(Date.now()).slice(-8)}${String(sequence).padStart(3, "0")}`;
  const check = (10 - ([...body].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10)) % 10;
  const gtin = `${body}${check}`;
  await linkCatalogBarcode(db, shadeId, gtin);
  const captureId = await startScan("owner", { gtin });
  const saved = await call("capture-finalize", { params: { captureId } });
  assert.deepEqual([saved.status, saved.body.status], [200, "matched"]);
  return captureId;
}

dbTest("the old finalize counts no bottles that a wishlist or archived polish kept (#1039)", async () => {
  for (const [status, quantity, after] of [
    ["archived", 3, "owned, 1"],
    ["wishlist", 3, "owned, 1"],
    ["owned", 3, "owned, 4"],
    ["destash", 3, "destash, 4"],
  ]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status, quantity });
    const captureId = await finalizedScan(shadeId);
    const now = await row(shadeId);
    assert.equal(`${now.status}, ${now.quantity}`, after);
    // And it can be taken back like any other save of a scan.
    assert.equal((await undo(captureId)).status, 200);
    assert.deepEqual(await row(shadeId), { status, quantity });
  }
});

dbTest("a scan's Add without a number is the first bottle of a polish that is off the shelf (#1039)", async () => {
  for (const [status, after] of [["archived", 1], ["wishlist", 1], ["destash", 3], ["owned", 3]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status, quantity: 3 });
    await put(shadeId, { status: "owned", captureId: await startScan(), saveId: randomUUID() });
    assert.deepEqual(await row(shadeId), { status: "owned", quantity: after }, status);
  }
});

dbTest("I didn't buy another takes one bottle off whatever was set since, once (#1039)", async () => {
  const takeOne = (captureId) =>
    call("capture-undo", { params: { captureId }, body: { takeOneBottle: true }, headers: { "content-type": "application/json" } });
  for (const [since, after] of [[null, 1], [5, 4], [1, 1], [3, 2]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 1 });
    const captureId = await startScan();
    await put(shadeId, { status: "owned", addBottle: true, captureId, saveId: randomUUID() });
    assert.equal((await row(shadeId)).quantity, 2);
    if (since) {
      await put(shadeId, { quantity: since });
      if (since > 1) assert.equal((await undo(captureId)).body.code, "changed_since", "the exact undo still refuses");
    }
    const first = await takeOne(captureId);
    assert.deepEqual([first.status, first.body.restored], [200, { status: "owned", quantity: after }]);
    // The answer was lost; five bottles by the time it is sent again.
    await put(shadeId, { quantity: 5 });
    assert.deepEqual((await takeOne(captureId)).body.restored, { status: "owned", quantity: after });
    assert.deepEqual(await row(shadeId), { status: "owned", quantity: 5 });
  }
  const archived = await catalogShade();
  await put(archived, { status: "owned", quantity: 1 });
  const captureId = await startScan();
  await put(archived, { status: "owned", addBottle: true, captureId, saveId: randomUUID() });
  await put(archived, { status: "archived" });
  assert.equal((await takeOne(captureId)).body.code, "changed_since");
  assert.deepEqual(await row(archived), { status: "archived", quantity: 2 });
});

const bought = async (shadeId) => {
  const [captureId, saveId] = [await startScan(), randomUUID()];
  assert.equal((await put(shadeId, { status: "owned", addBottle: true, captureId, saveId })).status, 200);
  return captureId;
};
const notBought = (captureId, more) =>
  call("capture-undo", {
    params: { captureId },
    body: { takeOneBottle: true, ...more },
    headers: { "content-type": "application/json" },
  });

dbTest("two scans that each counted a bottle are both taken back, in any order (#1039)", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 1 });
    const scans = [await bought(shadeId), await bought(shadeId)];
    assert.equal((await row(shadeId)).quantity, 3);
    for (const index of order) assert.equal((await notBought(scans[index])).status, 200);
    assert.deepEqual(await row(shadeId), { status: "owned", quantity: 1 });
  }
});

dbTest("a save without an answer counts nothing once the scan was undone (#1039)", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 1 });
  const captureId = await bought(shadeId);
  const pendingSaveId = randomUUID();
  assert.equal((await notBought(captureId, { pendingSaveId })).status, 200);
  const late = await put(shadeId, { status: "owned", addBottle: true, captureId, saveId: pendingSaveId });
  assert.deepEqual([late.status, late.body.code], [409, "save_taken_back"]);
  assert.deepEqual(await row(shadeId), { status: "owned", quantity: 1 });
  assert.equal((await notBought(captureId, { pendingSaveId: "z" })).status, 400);
});

dbTest("inventory mode's undo, then the shelf's: both bottles of the scan go (#1039)", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  await db.query(`UPDATE capture_session SET matched_shade_id = $2 WHERE capture_uuid = $1`, [captureId, shadeId]);
  const { transaction } = require("../dist/lib/db");
  const { autoAddScan, undoAutoAdd } = require("../dist/lib/capture-auto-add");
  const scan = { userId: users.owner, captureId };
  await transaction((client) => autoAddScan(client, { ...scan, shadeId, available: true }));
  await put(shadeId, { status: "owned", addBottle: true, captureId, saveId: randomUUID() });
  assert.equal((await row(shadeId)).quantity, 2);
  assert.equal((await transaction((client) => undoAutoAdd(client, scan))).response.result, "one_less");
  assert.deepEqual((await notBought(captureId)).body.restored, null);
  assert.equal(await row(shadeId), null);
});

dbTest("inventory mode's undo, then the shelf's, leave the bottles counted elsewhere (#1039)", async () => {
  const { transaction } = require("../dist/lib/db");
  const { autoAddScan, undoAutoAdd } = require("../dist/lib/capture-auto-add");
  const addedByRun = async () => {
    const shadeId = await catalogShade();
    const captureId = await startScan();
    await db.query(`UPDATE capture_session SET matched_shade_id = $2 WHERE capture_uuid = $1`, [captureId, shadeId]);
    await transaction((client) => autoAddScan(client, { userId: users.owner, captureId, shadeId, available: true }));
    await put(shadeId, { status: "owned", addBottle: true, captureId, saveId: randomUUID() });
    return { shadeId, undoBoth: async () => {
      await transaction((client) => undoAutoAdd(client, { userId: users.owner, captureId }));
      return notBought(captureId);
    } };
  };
  // Five set on the list: 5, less the automatic one, less the other.
  const set = await addedByRun();
  await put(set.shadeId, { quantity: 5 });
  assert.deepEqual((await set.undoBoth()).body.restored, { status: "owned", quantity: 3 });
  assert.deepEqual(await row(set.shadeId), { status: "owned", quantity: 3 });
  // Another scan's bottle.
  const scanned = await addedByRun();
  await bought(scanned.shadeId);
  assert.equal((await row(scanned.shadeId)).quantity, 3);
  await scanned.undoBoth();
  assert.deepEqual(await row(scanned.shadeId), { status: "owned", quantity: 1 });
});

dbTest("I didn't buy another keeps what the barcode means (#1039)", async () => {
  const learned = async (shadeId) =>
    (await db.query(`SELECT 1 FROM user_shade_barcode WHERE user_id = $1 AND shade_id = $2`, [users.owner, shadeId])).rows.length;
  for (const [takeOneBottle, left] of [[true, 1], [false, 0]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 1 });
    const captureId = await startScan();
    const body = { shadeId: String(shadeId), brand: BRAND, name: "x", color: "", addBottle: true, captureId, barcode: GTIN, barcodeFormat: "ean_13" };
    assert.equal((await call("polishes-create", { body })).status, 201);
    assert.deepEqual([(await row(shadeId)).quantity, await learned(shadeId)], [2, 1]);
    const headers = { "content-type": "application/json" };
    assert.equal((await call("capture-undo", { params: { captureId }, body: { takeOneBottle }, headers })).status, 200);
    assert.deepEqual([(await row(shadeId)).quantity, await learned(shadeId)], [1, left]);
    await db.query(`DELETE FROM user_shade_barcode WHERE user_id = $1`, [users.owner]);
  }
});

dbTest("a late repeat of the undo leaves a bottle that was added again", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  await undo(captureId);
  await put(shadeId, { status: "owned", quantity: 1 });
  assert.equal((await undo(captureId)).status, 200);
  assert.deepEqual(await row(shadeId), { status: "owned", quantity: 1 });
});

dbTest("a wishlisted polish that was added goes back to the wishlist", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist", quantity: 0 });
  const captureId = await startScan();
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  const answer = await undo(captureId);
  assert.deepEqual(answer.body.restored, { status: "wishlist", quantity: 0 });
  assert.deepEqual(await row(shadeId), { status: "wishlist", quantity: 0 });
});

dbTest("an Add sent twice, because its answer was lost, is still taken back whole", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await undo(captureId)).body.restored, null);
  assert.equal(await row(shadeId), null);
});

dbTest("another bottle, or a note, since the save: nothing is taken back", async () => {
  for (const change of [{ quantity: 2 }, { notes: "from Angela" }]) {
    const shadeId = await catalogShade();
    const captureId = await startScan();
    await put(shadeId, { status: "owned", quantity: 1, captureId });
    await put(shadeId, change);
    const answer = await undo(captureId);
    assert.equal(answer.status, 409);
    assert.equal(answer.body.code, "changed_since");
    assert.equal((await row(shadeId)).status, "owned");
  }
});

const create = (captureId, name, extra = {}) =>
  call("polishes-create", { body: { brand: BRAND, name, color: "red", captureId, status: "owned", quantity: 1, ...extra } });

dbTest("a shade the card created goes with it, and its barcode is forgotten", async () => {
  const captureId = await startScan("owner", { gtin: GTIN });
  const created = await create(captureId, shadeName());
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const learned = () => db.query(`SELECT 1 FROM user_shade_barcode WHERE user_id = $1 AND gtin = $2`, [users.owner, GTIN]);
  assert.equal((await learned()).rowCount, 1);
  const answer = await undo(captureId);
  assert.equal(answer.body.shadeDeleted, true);
  assert.equal((await db.query(`SELECT 1 FROM shade WHERE shade_id = $1`, [created.body.id])).rowCount, 0);
  assert.equal((await learned()).rowCount, 0);
  // The scan can be saved again.
  const again = await create(captureId, shadeName());
  assert.equal(again.status, 201);
  assert.notEqual(again.body.id, created.body.id);
  assert.deepEqual(await row(again.body.id), { status: "owned", quantity: 1 });
});

dbTest("undoing the second save of a scan keeps what the first one did", async () => {
  const gtin = "9780201379624";
  const captureId = await startScan("owner", { gtin });
  const wished = await create(captureId, shadeName(), { status: "wishlist", quantity: 0 });
  await put(wished.body.id, { status: "owned", quantity: 1, captureId });
  assert.deepEqual((await undo(captureId)).body.restored, { status: "wishlist", quantity: 0 });
  const learned = await db.query(`SELECT shade_id::text AS id FROM user_shade_barcode WHERE user_id = $1 AND gtin = $2`, [users.owner, gtin]);
  assert.deepEqual(learned.rows, [{ id: String(wished.body.id) }]);
  // One scan is still one bottle: a create gets the wishlisted one.
  assert.equal((await create(captureId, shadeName())).body.id, wished.body.id);
});

dbTest("an Add after an undo is the scan's polish again", async () => {
  const captureId = await startScan();
  await create(captureId, shadeName());
  await undo(captureId);
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await create(captureId, shadeName())).body.id, String(shadeId));
});

dbTest("a polish that was wishlisted before the scan does not answer for it after an undo", async () => {
  const wished = await catalogShade();
  await put(wished, { status: "wishlist", quantity: 0 });
  const captureId = await startScan();
  await put(wished, { status: "owned", quantity: 1, captureId });
  await undo(captureId);
  assert.notEqual((await create(captureId, shadeName())).body.id, String(wished));
});

dbTest("a card saved for a polish already owned adds a bottle, and undo takes back just that one", async () => {
  const name = shadeName();
  const owned = await create(await startScan(), name);
  await put(owned.body.id, { quantity: 2, notes: "from Angela" });
  const captureId = await startScan();
  const again = await create(captureId, name);
  assert.deepEqual([again.body.id, again.body.quantity], [owned.body.id, 3]);
  assert.deepEqual((await undo(captureId)).body.restored, { status: "owned", quantity: 2 });
  const { rows } = await db.query(`SELECT quantity, notes FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [users.owner, owned.body.id]);
  assert.deepEqual(rows, [{ quantity: 2, notes: "from Angela" }]);
});

dbTest("a created shade something else uses stays", async () => {
  const captureId = await startScan();
  const created = await create(captureId, shadeName());
  await db.query(`INSERT INTO user_inventory_item (user_id, shade_id) VALUES ($1, $2)`, [users.other, created.body.id]);
  const answer = await undo(captureId);
  assert.equal(answer.body.shadeDeleted, false);
  assert.equal(await row(created.body.id), null);
  assert.deepEqual(await row(created.body.id, "other"), { status: "owned", quantity: 1 });
});

dbTest("the caller's own shade that was there before stays", async () => {
  const name = shadeName();
  const first = await create(await startScan(), name);
  await call("polishes-mutate", { method: "DELETE", params: { id: first.body.id } });
  const captureId = await startScan();
  assert.equal((await create(captureId, name)).body.id, first.body.id);
  assert.equal((await undo(captureId)).body.shadeDeleted, false);
});

dbTest("a barcode that meant another polish means it again", async () => {
  const gtin = "5901234123457";
  const earlier = await catalogShade();
  await db.query(`INSERT INTO user_shade_barcode (user_id, gtin, shade_id) VALUES ($1, $2, $3)`, [users.owner, gtin, earlier]);
  const captureId = await startScan("owner", { gtin });
  await create(captureId, shadeName());
  await undo(captureId);
  const { rows } = await db.query(`SELECT shade_id::int AS id FROM user_shade_barcode WHERE user_id = $1 AND gtin = $2`, [users.owner, gtin]);
  assert.deepEqual(rows, [{ id: earlier }]);
});

dbTest("nobody can undo another user's scan, and a client cannot write the record", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 1 });
  const captureId = await startScan("owner", { saveUndo: { shadeId: String(shadeId), before: null, after: { status: "owned", quantity: 1 } } });
  assert.equal((await undo(captureId, "other")).status, 404);
  const answer = await undo(captureId);
  assert.equal(answer.status, 409);
  assert.equal(answer.body.code, "nothing_to_undo");
  assert.ok(await row(shadeId));
});

dbTest("a row with the user's own details on it is never deleted, also when the save brought them", async () => {
  const name = shadeName();
  const captureId = await startScan();
  const created = await create(captureId, name, { notes: "from Angela" });
  const answer = await undo(captureId);
  assert.deepEqual([answer.status, answer.body.code], [409, "changed_since"]);
  assert.match(answer.body.error, /your own notes/);
  assert.deepEqual(await row(created.body.id), { status: "owned", quantity: 1 });
});

const takeBack = (captureId, saveId) => call("capture-take-back", { params: { captureId }, body: { saveId } });

dbTest("a named save of the review pass is taken back once, by whichever undo comes first", async () => {
  for (const undoFirst of [true, false]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 3 });
    const captureId = await startScan();
    const saveId = randomUUID();
    const save = () => put(shadeId, { status: "owned", addBottle: true, captureId, saveId });
    assert.equal((await save()).body.quantity, 4);
    if (undoFirst) {
      assert.deepEqual((await undo(captureId)).body.restored, { status: "owned", quantity: 3 });
      assert.equal((await takeBack(captureId, saveId)).body.result, "nothing");
    } else {
      assert.equal((await takeBack(captureId, saveId)).body.result, "restored");
      assert.equal((await undo(captureId)).body.code, "nothing_to_undo");
    }
    assert.deepEqual(await row(shadeId), { status: "owned", quantity: 3 }, "taken back once");
    assert.equal((await save()).status, 409, "a late copy of the save writes nothing");
    assert.deepEqual(await row(shadeId), { status: "owned", quantity: 3 });
  }
});

dbTest("an automatic add that arrives after an undo adds nothing", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  await db.query(`UPDATE capture_session SET matched_shade_id = $2 WHERE capture_uuid = $1`, [captureId, shadeId]);
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  await undo(captureId);
  const { transaction } = require("../dist/lib/db");
  const { autoAddScan } = require("../dist/lib/capture-auto-add");
  await assert.rejects(
    transaction((client) => autoAddScan(client, { userId: users.owner, captureId, shadeId, available: true })),
    { code: "no_confident_match" }
  );
  assert.equal(await row(shadeId), null);
});

dbTest("a create card that finds destash bottles counts one more, and undo puts them back in destash", async () => {
  const name = shadeName();
  const held = await create(await startScan(), name);
  await put(held.body.id, { status: "destash", quantity: 2 });
  const captureId = await startScan();
  const again = await create(captureId, name, { quantity: undefined, addBottle: true });
  assert.deepEqual([again.body.id, again.body.status, again.body.quantity], [held.body.id, "owned", 3]);
  assert.deepEqual((await undo(captureId)).body.restored, { status: "destash", quantity: 2 });
  assert.deepEqual(await row(held.body.id), { status: "destash", quantity: 2 });
});

dbTest("status says how the scan ended", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  const status = () => call("capture-status", { method: "GET", params: { captureId } });
  assert.equal((await status()).body.outcome, undefined);
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await status()).body.outcome, "added");
});
