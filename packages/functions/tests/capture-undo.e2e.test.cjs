/**
 * Undo of the save a Rapid Add scan made (`lib/capture-undo.ts`), on a real Postgres through the
 * compiled handlers, like `capture-overlap.e2e.test.cjs`. Uses users and shades of its own.
 *
 * Skipped when the database cannot be reached; with E2E_REQUIRE_HOST=true (CI) it fails instead.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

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

async function call(route, { user = "owner", method = "POST", params = {}, body } = {}) {
  const response = await routes[route].handler(
    {
      method,
      url: "http://localhost:7071/api/x",
      headers: { get: (name) => (name.toLowerCase() === "authorization" ? `Bearer dev:${users[user]}` : null) },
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

dbTest("status says how the scan ended", async () => {
  const shadeId = await catalogShade();
  const captureId = await startScan();
  const status = () => call("capture-status", { method: "GET", params: { captureId } });
  assert.equal((await status()).body.outcome, undefined);
  await put(shadeId, { status: "owned", quantity: 1, captureId });
  assert.equal((await status()).body.outcome, "added");
});
