/**
 * Two requests for one capture session that run at the same time save one bottle (#648).
 *
 * Runs the real compiled handlers in this process against a real Postgres (PG* / DATABASE_URL, else
 * local.settings.json); no Functions host. The overlap is forced, not hoped for: another connection
 * holds a row both requests need, each request is seen waiting on it (`pg_blocking_pids`), and only
 * then is it let go. Uses users, shades and sessions of its own and removes them.
 *
 * Skipped when the database cannot be reached; with E2E_REQUIRE_HOST=true (CI) it fails instead.
 * Run: npm run test:e2e --workspace=swatchwatch-functions
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const Module = require("node:module");
const { Client } = require("pg");
const sharp = require("sharp");
const { pgConfig, createTestShade, deleteTestShades, linkCatalogBarcode } = require("./helpers/catalog-barcode.cjs");

const BRAND = "__TEST__OVERLAP__";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

const routes = {};
const originalLoad = Module._load;
let db;
let closePool = async () => {};
let sessionLib;
let closeLib;
let unavailable = null;
const users = {};
const shades = [];
const skus = [];
let sequence = 0;

before(async () => {
  const config = pgConfig();
  db = new Client(config);
  db.on("error", () => {});
  try {
    await db.connect();
  } catch (error) {
    unavailable = `cannot reach Postgres (${error.message}); set PG* or DATABASE_URL`;
    return;
  }
  // The handlers' own pool reads PG* only.
  Object.assign(process.env, {
    PGHOST: db.host,
    PGPORT: String(db.port),
    PGDATABASE: db.database,
    PGUSER: db.user,
    ...(db.password ? { PGPASSWORD: db.password } : {}),
    AUTH_DEV_BYPASS: "true",
  });
  delete process.env.REDIS_URL;
  delete process.env.REDIS_KEY;
  delete process.env.AZURE_STORAGE_CONNECTION;

  Module._load = function (request, ...rest) {
    if (request !== "@azure/functions") return originalLoad.call(this, request, ...rest);
    return {
      app: { http: (name, options) => (routes[name] = options), storageQueue: () => {}, timer: () => {} },
      output: { storageQueue: (options) => options },
    };
  };
  require("../dist/functions/capture");
  require("../dist/functions/polishes");
  ({ closePool } = require("../dist/lib/db"));
  sessionLib = require("../dist/lib/capture-session");
  closeLib = require("../dist/lib/capture-session-close");
  Module._load = originalLoad;

  for (const name of ["owner", "other"]) {
    const { rows } = await db.query(`INSERT INTO app_user (external_id) VALUES ($1) RETURNING user_id AS id`, [
      `overlap-${name}-${RUN_ID}`,
    ]);
    users[name] = Number(rows[0].id);
  }
});

after(async () => {
  Module._load = originalLoad;
  if (!unavailable) {
    const ids = Object.values(users);
    const own = await db.query(`SELECT shade_id AS id FROM shade WHERE created_by_user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM capture_session WHERE user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM image_asset WHERE owner_type = 'user' AND owner_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM sku WHERE sku_id = ANY($1::bigint[]) OR shade_id = ANY($2::bigint[])`, [skus, shades]);
    await deleteTestShades(db, [...shades, ...own.rows.map((row) => Number(row.id))]);
    await closePool();
  }
  await db.end().catch(() => {});
});

/** `test`, skipped (or failed in CI) without a database. */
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
const finalize = (captureId, user) => call("capture-finalize", { user, params: { captureId } });
const answer = (captureId, body, user) => call("capture-answer", { user, params: { captureId }, body });
const create = (body, user) => call("polishes-create", { user, body });
const put = (id, body, user) => call("polishes-mutate", { user, method: "PUT", params: { id: String(id) }, body });
const remove = (id) => call("polishes-mutate", { method: "DELETE", params: { id: String(id) } });
const skip = (captureId, surface) => answer(captureId, { skipSurface: surface });
/** A photo whose barcode the phone decoded, so nothing has to read it. `shade` makes each a different picture. */
async function photo(captureId, shade, quality) {
  const png = await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: shade, g: 60, b: 90 } } }).png().toBuffer();
  const body = {
    frameType: "barcode",
    imageBlobUrl: `data:image/png;base64,${png.toString("base64")}`,
    quality: { gtin: nextGtin(), barcodeFormat: "ean_13", ...quality },
  };
  return () => call("capture-frame", { params: { captureId }, body });
}
const dismiss = (captureId) => call("capture-dismiss", { params: { captureId } });

async function catalogShade(name) {
  const id = await createTestShade(db, { brand: BRAND, name: `${name} ${RUN_ID}` });
  shades.push(id);
  return id;
}

/** A valid EAN-13 nobody else uses. */
function nextGtin() {
  sequence += 1;
  const digits = `29${String(Date.now()).slice(-7)}${String(sequence).padStart(3, "0")}`;
  const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return `${digits}${(10 - (sum % 10)) % 10}`;
}

/** A session whose scanned barcode matches the returned catalog shade. */
async function scannedSession(name) {
  const shadeId = await catalogShade(name);
  const gtin = nextGtin();
  await linkCatalogBarcode(db, shadeId, gtin);
  return { shadeId, captureId: await newSession({ gtin, barcodeFormat: "ean_13" }) };
}

async function newSession(metadata = {}, { status = "processing", question = null } = {}) {
  const captureId = randomUUID();
  const { rows } = await db.query(
    `INSERT INTO capture_session (capture_uuid, user_id, status, metadata) VALUES ($1::uuid, $2, $3, $4)
     RETURNING capture_session_id AS id`,
    [captureId, users.owner, status, metadata]
  );
  if (question) {
    await db.query(
      `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type, options_json, status)
       VALUES ($1, $2, '?', 'single_select', $3::jsonb, 'open')`,
      [rows[0].id, question.key, JSON.stringify(question.options ?? [])]
    );
  }
  return captureId;
}

async function openQuestionId(captureId) {
  const { rows } = await db.query(
    `SELECT q.capture_question_id::text AS id FROM capture_question q
     JOIN capture_session cs USING (capture_session_id) WHERE cs.capture_uuid = $1::uuid AND q.status = 'open'`,
    [captureId]
  );
  return rows[0]?.id;
}

const inventory = async (shadeIds) =>
  (
    await db.query(
      `SELECT shade_id::int AS "shadeId", quantity, status FROM user_inventory_item
       WHERE user_id = $1 AND shade_id = ANY($2::bigint[])`,
      [users.owner, [shadeIds].flat()]
    )
  ).rows;

const storedSession = async (captureId) =>
  (
    await db.query(
      `SELECT status, outcome, accepted_entity_id::int AS "acceptedEntityId", metadata
       FROM capture_session WHERE capture_uuid = $1::uuid`,
      [captureId]
    )
  ).rows[0];

const submittedShades = async (name) =>
  (
    await db.query(
      `SELECT shade_id::int AS id FROM shade WHERE created_by_user_id = $1 AND shade_name_canonical LIKE $2`,
      [users.owner, `${name}%`]
    )
  ).rows.map((row) => row.id);

/** Backends waiting for `pid`, directly or behind another waiter. */
const WAITING_SQL = `WITH RECURSIVE waiting(pid) AS (
  SELECT a.pid FROM pg_stat_activity a WHERE a.wait_event_type = 'Lock' AND $1::int = ANY(pg_blocking_pids(a.pid))
  UNION
  SELECT a.pid FROM pg_stat_activity a JOIN waiting w ON w.pid = ANY(pg_blocking_pids(a.pid))
  WHERE a.wait_event_type = 'Lock'
) SELECT count(*)::int AS n FROM waiting`;

/**
 * Starts each request while another connection holds the row `hold` locks, one after the other and
 * each only once the one before it is seen waiting; then lets go and returns what they answered.
 */
async function overlap(hold, requests) {
  const blocker = new Client(pgConfig());
  await blocker.connect();
  const running = [];
  try {
    await blocker.query("BEGIN");
    await blocker.query(hold.sql, hold.params);
    const { rows } = await blocker.query("SELECT pg_backend_pid() AS pid");
    for (const request of requests) {
      running.push(request());
      const deadline = Date.now() + 5000;
      while ((await db.query(WAITING_SQL, [rows[0].pid])).rows[0].n < running.length) {
        assert.ok(Date.now() < deadline, `request ${running.length} never waited: they did not overlap`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    await blocker.query(hold.undo ? "ROLLBACK" : "COMMIT");
    return await Promise.all(running);
  } finally {
    await blocker.end();
    await Promise.allSettled(running);
  }
}
const sessionRow = (captureId) => ({
  sql: `SELECT 1 FROM capture_session WHERE capture_uuid = $1::uuid FOR UPDATE`,
  params: [captureId],
});

dbTest("two finalizes add one bottle and answer the same", async () => {
  const { shadeId, captureId } = await scannedSession("Finalize");
  const [first, second] = await overlap(sessionRow(captureId), [() => finalize(captureId), () => finalize(captureId)]);
  assert.deepEqual(first, { status: 200, body: { captureId, status: "matched" } });
  assert.deepEqual(second.body.status, "matched");
  assert.equal(second.status, 200);
  assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }]);
  assert.equal((await finalize(captureId)).body.status, "matched", "a later retry");
  assert.equal((await inventory(shadeId))[0].quantity, 1);
});

dbTest("two finalizes of a SKU without a shade make one inventory row", async () => {
  // No (user, shade) index covers this one: without the lock it is two rows.
  const { shadeId, captureId } = await scannedSession("Bare SKU");
  const { rows } = await db.query(`UPDATE sku SET shade_id = NULL WHERE shade_id = $1 RETURNING sku_id::int AS id`, [shadeId]);
  skus.push(rows[0].id);
  const answers = await overlap(sessionRow(captureId), [() => finalize(captureId), () => finalize(captureId)]);
  assert.deepEqual(answers.map((a) => a.body.status), ["matched", "matched"]);
  const saved = await db.query(`SELECT quantity FROM user_inventory_item WHERE user_id = $1 AND sku_id = $2`, [
    users.owner,
    rows[0].id,
  ]);
  assert.deepEqual(saved.rows, [{ quantity: 1 }]);
});

dbTest("a skip sent again asks for the same photo, however often (#827)", async () => {
  process.env.BOTTLE_CAPTURE_ENABLED = "true";
  try {
    const captureId = await newSession();
    const answers = await overlap(sessionRow(captureId), [() => skip(captureId, "front"), () => skip(captureId, "front")]);
    answers.push(await skip(captureId, "front"), await skip(captureId, "front"));
    assert.deepEqual(answers.map((a) => a.status), [200, 200, 200, 200], JSON.stringify(answers));
    const asked = answers.map((a) => a.body.nextFrame?.surface);
    assert.deepEqual(asked, Array(4).fill(asked[0]));
    const { metadata } = await storedSession(captureId);
    assert.deepEqual(Object.values(metadata.bottle.prompts), [1], "one ask is counted once");
  } finally {
    delete process.env.BOTTLE_CAPTURE_ENABLED;
  }
});

dbTest("two answers picking a candidate add one bottle and answer the same", async () => {
  const shadeId = await catalogShade("Pick");
  const question = { key: "candidate_select", options: [`${shadeId}: Pick`, "skip"] };
  const captureId = await newSession({}, { status: "needs_question", question });
  const notOffered = await catalogShade("Not offered");
  const wrong = await answer(captureId, { questionId: await openQuestionId(captureId), answer: String(notOffered) });
  assert.equal(wrong.status, 400, "a shade the scan did not offer (#712)");
  assert.deepEqual(await inventory(notOffered), []);
  const pick = { questionId: await openQuestionId(captureId), answer: `${shadeId}:Pick` };
  const [first, second] = await overlap(sessionRow(captureId), [() => answer(captureId, pick), () => answer(captureId, pick)]);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.body.status, "matched");
  assert.deepEqual(second, first);
  assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }]);
  assert.deepEqual(await answer(captureId, pick), first, "a later retry");
  assert.equal((await inventory(shadeId))[0].quantity, 1);
});

dbTest("two typed answers whose search matches add one bottle and answer the same", async () => {
  const { shadeId, captureId } = await scannedSession("Typed");
  await db.query(`UPDATE capture_session SET status = 'needs_question' WHERE capture_uuid = $1::uuid`, [captureId]);
  await db.query(
    `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type, status)
     SELECT capture_session_id, 'brand_shade', '?', 'free_text', 'open' FROM capture_session WHERE capture_uuid = $1::uuid`,
    [captureId]
  );
  const typed = { questionId: await openQuestionId(captureId), answer: `${BRAND} - Typed ${RUN_ID}` };
  const [first, second] = await overlap(sessionRow(captureId), [() => answer(captureId, typed), () => answer(captureId, typed)]);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.body.status, "matched");
  assert.deepEqual(second, first);
  assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }]);
});

dbTest("two creates make one private shade, and the second answers with the first's polish", async () => {
  const captureId = await newSession();
  const name = `Create ${RUN_ID}`;
  await catalogShade("Brand exists");
  const body = { brand: BRAND, name, color: "red", status: "owned", quantity: 1, captureId };
  const [first, second] = await overlap(sessionRow(captureId), [() => create(body), () => create(body)]);
  const made = await submittedShades(name);
  assert.equal(made.length, 1, `shades made: ${made}`);
  assert.equal(first.status, 201, JSON.stringify(first));
  // The same answer, except that by then the polish is on the list already.
  assert.deepEqual([first, second].map((r) => r.body.saved.alreadyHeld).sort(), [false, true]);
  const withoutHeld = (r) => ({ ...r, body: { ...r.body, saved: { ...r.body.saved, alreadyHeld: null } } });
  assert.deepEqual(withoutHeld(second), withoutHeld(first));
  assert.deepEqual(await inventory(made), [{ shadeId: made[0], quantity: 1, status: "owned" }]);

  // A retry after the card was edited is still this scan: it shows what was saved.
  const retry = await create({ ...body, name: `${name} edited` });
  assert.deepEqual([retry.status, retry.body.id, retry.body.name], [201, first.body.id, name]);
  assert.equal((await submittedShades(name)).length, 1);
});

// The create card's name differs from the shade the other route saves, so a create that does not see
// that save makes a second bottle.
for (const saver of ["finalize", "answer", "PUT"]) {
  dbTest(`a create and a save by ${saver} on one scan save one bottle, whichever is first`, async () => {
    for (const createFirst of [false, true]) {
      const { shadeId, captureId } = await scannedSession(`Mixed ${saver} ${createFirst}`);
      const name = `Mixed create ${saver} ${createFirst} ${RUN_ID}`;
      const body = { brand: BRAND, name, color: "red", status: "owned", quantity: 1, captureId };
      if (saver === "answer") {
        await db.query(
          `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type, options_json, status)
           SELECT capture_session_id, 'candidate_select', '?', 'single_select', $2::jsonb, 'open'
           FROM capture_session WHERE capture_uuid = $1::uuid`,
          [captureId, JSON.stringify([`${shadeId}: x`, "skip"])]
        );
      }
      const questionId = await openQuestionId(captureId);
      const saves = {
        finalize: () => finalize(captureId),
        answer: () => answer(captureId, { questionId, answer: `${shadeId}:x` }),
        PUT: () => put(shadeId, { status: "owned", quantity: 1, captureId }),
      };
      // A PUT names the shade it saves and does as told, so only a create after it is a repeat.
      if (saver === "PUT" && createFirst) continue;
      const order = createFirst ? [() => create(body), saves[saver]] : [saves[saver], () => create(body)];
      const answers = await overlap(sessionRow(captureId), order);
      const [saved, created] = createFirst ? [answers[1], answers[0]] : answers;
      assert.deepEqual([saved.status, created.status], [200, 201], JSON.stringify(answers));
      if (saver !== "PUT") assert.equal(saved.body.status, "matched");

      const made = await submittedShades(name);
      assert.equal(made.length, createFirst ? 1 : 0, `shades made: ${made}`);
      const kept = createFirst ? made[0] : shadeId;
      assert.equal(String(created.body.id), String(kept));
      assert.deepEqual(await inventory([shadeId, ...made]), [{ shadeId: kept, quantity: 1, status: "owned" }]);

      if (createFirst) continue;
      // Deleted since: nothing is saved for the scan any more, so a create goes ahead.
      await db.query(`DELETE FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [users.owner, shadeId]);
      assert.equal((await create(body)).body.name, name);
    }
  });
}

dbTest("an Add and a finalize on one scan add one bottle and do not deadlock", async () => {
  const { shadeId, captureId } = await scannedSession("Add");
  await db.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 0, 'wishlist')`, [
    users.owner,
    shadeId,
  ]);
  // The inventory row is what is held here: a save that took it before the session would then wait
  // for a finalize that has the session and waits for the row.
  const answers = await overlap(
    { sql: `SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`, params: [users.owner, shadeId] },
    [() => put(shadeId, { status: "owned", quantity: 1, captureId }), () => finalize(captureId)]
  );
  assert.deepEqual(answers.map((a) => a.status), [200, 200], JSON.stringify(answers));
  assert.equal(answers[1].body.status, "matched");
  assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }]);
});

dbTest("two Adds and two renaming saves through PUT stay one bottle and one shade", async () => {
  const shadeId = await catalogShade("Put");
  const captureId = await newSession();
  const add = { status: "owned", quantity: 2, captureId };
  const adds = await overlap(sessionRow(captureId), [() => put(shadeId, add), () => put(shadeId, add)]);
  assert.deepEqual(adds.map((a) => [a.status, a.body.quantity]), [[200, 2], [200, 2]]);

  const other = await newSession();
  const name = `Put new ${RUN_ID}`;
  const save = { brand: BRAND, name, status: "owned", captureId: other };
  const saves = await overlap(sessionRow(other), [() => put(shadeId, save), () => put(shadeId, save)]);
  assert.deepEqual(saves.map((a) => a.status), [200, 200]);
  assert.equal((await submittedShades(name)).length, 1);
});

dbTest("a photo's slot being taken does not deadlock with deleting the account (#828)", async () => {
  const { rows } = await db.query(`INSERT INTO app_user (external_id) VALUES ($1) RETURNING user_id AS id`, [`overlap-gone-${RUN_ID}`]);
  users.gone = Number(rows[0].id);
  // Older than the window, so taking a slot also removes it.
  await db.query(`INSERT INTO capture_frame_attempt (user_id, created_at) VALUES ($1, now() - interval '2 hours')`, [users.gone]);
  const { transaction } = require("../dist/lib/db");
  const { reserveCaptureFrame } = require("../dist/lib/capture-rate-limit");
  const { deleteAccountRows, LOCK_ACCOUNT_SQL } = require("../dist/lib/account-deletion");
  const deletion = new Client(pgConfig());
  await deletion.connect();
  let slot;
  try {
    await deletion.query("BEGIN");
    await deletion.query("SET LOCAL deadlock_timeout = '50ms'");
    await deletion.query(LOCK_ACCOUNT_SQL, [users.gone]);
    const { rows: self } = await deletion.query("SELECT pg_backend_pid() AS pid");
    slot = reserveCaptureFrame({ userId: users.gone }, { transaction }).then(() => "taken", () => "refused");
    const deadline = Date.now() + 1500;
    while ((await db.query(WAITING_SQL, [self[0].pid])).rows[0].n < 1) {
      assert.ok(Date.now() < deadline, "the reservation never waited: they did not overlap");
    }
    assert.equal((await deleteAccountRows(deletion, users.gone)).status, "deleted");
    await deletion.query("COMMIT");
    assert.equal(await slot, "refused", "there is no account to take a slot for");
  } finally {
    await deletion.end();
    await slot;
  }
});

dbTest("first adds of one shade from several scans at once all land on one row (#850)", async () => {
  // Every add waits for a row that is then taken back, so they all find no row and insert together.
  // Which of them collide is up to Postgres, hence several rounds.
  for (let round = 0; round < 12; round += 1) {
    const shadeId = await catalogShade(`Together ${round}`);
    const scans = await Promise.all(Array.from({ length: 6 }, () => newSession()));
    const answers = await overlap(
      { sql: `INSERT INTO user_inventory_item (user_id, shade_id) VALUES ($1, $2)`, params: [users.owner, shadeId], undo: true },
      scans.map((captureId) => () => put(shadeId, { status: "owned", quantity: 1, captureId }))
    );
    assert.deepEqual(answers.map((a) => a.status), scans.map(() => 200), `round ${round}`);
    assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }]);
  }
});

dbTest("a scan's Wishlist that lands after its Add leaves the bottle owned (#851)", async () => {
  const shadeId = await catalogShade("Late");
  const captureId = await newSession();
  const answers = await overlap(sessionRow(captureId), [
    () => put(shadeId, { status: "owned", quantity: 2, captureId }),
    () => put(shadeId, { status: "wishlist", captureId }),
  ]);
  assert.deepEqual(answers.map((a) => [a.status, a.body.status, a.body.quantity]), [[200, "owned", 2], [200, "owned", 2]]);
  assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 2, status: "owned" }]);
  assert.equal((await storedSession(captureId)).outcome, "added");

  // The create card's Wishlist sends quantity 0 with it, and here comes from another scan.
  const other = await newSession();
  const created = await create({ shadeId: String(shadeId), status: "wishlist", quantity: 0, captureId: other });
  assert.deepEqual([created.status, created.body.status, created.body.quantity], [201, "owned", 2]);

  // Moving an owned polish to the wishlist on purpose carries no scan, and still works; so does a
  // scan's Wishlist for a polish that is not owned.
  assert.equal((await put(shadeId, { status: "wishlist" })).body.status, "wishlist");
  await put(shadeId, { status: "archived" });
  assert.equal((await put(shadeId, { status: "wishlist", captureId: await newSession() })).body.status, "wishlist");
});

dbTest("a photo being saved, a dismissal and the hourly sweep do not deadlock with a finalize", async () => {
  const { shadeId, captureId } = await scannedSession("Photo");
  await db.query(`UPDATE capture_session SET updated_at = now() - interval '25 hours' WHERE capture_uuid = $1::uuid`, [captureId]);
  const { rows } = await db.query(`SELECT capture_session_id AS id FROM capture_session WHERE capture_uuid = $1::uuid`, [captureId]);
  const frame = new Client(pgConfig());
  frame.on("error", () => {});
  await frame.connect();
  // If a finalize ever waits for the photo again, Postgres ends this transaction and the test fails.
  await frame.query("SET idle_in_transaction_session_timeout = '10s'");
  try {
    // What the frame route's transaction does, stopped half way: the insert holds the foreign-key
    // lock on the session, and the update comes last.
    await frame.query("BEGIN");
    await frame.query(
      `WITH image AS (
         INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', $2, 'inline:overlap') RETURNING image_id
       )
       INSERT INTO capture_frame (capture_session_id, image_id, frame_type) SELECT $1, image_id, 'label' FROM image`,
      [rows[0].id, users.owner]
    );
    const [finalized] = await Promise.all([
      finalize(captureId),
      dismiss(captureId),
      db.query(closeLib.CLOSE_STALE_CAPTURE_SESSIONS_SQL, [closeLib.STALE_CAPTURE_SESSION_HOURS, [rows[0].id], ["abandoned"]]),
    ]);
    assert.equal(finalized.body.status, "matched", "it does not wait for the photo");
    await frame.query(`UPDATE capture_session SET updated_at = now() WHERE capture_session_id = $1`, [rows[0].id]);
    await frame.query("COMMIT");
  } finally {
    await frame.end();
  }
  assert.equal((await storedSession(captureId)).outcome, "added");
  assert.equal((await inventory(shadeId))[0].quantity, 1);
});

dbTest("a dismissal and a save do not deadlock when the session has just changed and a photo is being saved (#766)", async () => {
  for (const dismissFirst of [true, false]) {
    const { shadeId, captureId } = await scannedSession(`Dismiss ${dismissFirst}`);
    const frame = new Client(pgConfig());
    frame.on("error", () => {});
    await frame.connect();
    try {
      // The photo's insert keeps its foreign-key lock on the session until it commits.
      await frame.query("BEGIN");
      await frame.query(
        `WITH image AS (
           INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', $2, 'inline:overlap') RETURNING image_id
         )
         INSERT INTO capture_frame (capture_session_id, image_id, frame_type)
         SELECT cs.capture_session_id, image_id, 'label' FROM image, capture_session cs WHERE cs.capture_uuid = $1::uuid`,
        [captureId, users.owner]
      );
      // Both requests start on the version of the row that this update replaces.
      const change = { sql: `UPDATE capture_session SET updated_at = now() WHERE capture_uuid = $1::uuid`, params: [captureId] };
      const requests = [() => dismiss(captureId), () => finalize(captureId)];
      const answers = await overlap(change, dismissFirst ? requests : requests.reverse());
      assert.deepEqual(answers.map((a) => a.status), [200, 200], JSON.stringify(answers));
      await frame.query("COMMIT");
    } finally {
      await frame.end();
    }
    assert.equal((await storedSession(captureId)).outcome, "added");
    assert.equal((await inventory(shadeId))[0].quantity, 1);
  }
});

dbTest("a photo and a skip, or two photos, that overlap both count (#807)", async () => {
  // The guided flow, and only for this test.
  process.env.BOTTLE_CAPTURE_ENABLED = "true";
  try {
    for (const photoFirst of [true, false]) {
      const captureId = await newSession({ bottle: { brand: { id: null, name: BRAND }, prompts: {}, skipped: [] } });
      const requests = [await photo(captureId, 10, { surface: "bottom" }), () => skip(captureId, "glass")];
      // Both have read the session by the time the first of them may change it.
      const answers = await overlap(sessionRow(captureId), photoFirst ? requests : requests.reverse());
      assert.deepEqual(answers.map((a) => a.status).sort(), [200, 201], JSON.stringify(answers));
      const { metadata } = await storedSession(captureId);
      assert.deepEqual(metadata.bottle.skipped, ["glass"], `the skip is kept (photo first: ${photoFirst})`);
      assert.equal(metadata.bottle.brand.name, BRAND);
      assert.equal(metadata.pipeline.ingest.framesReceived, 1);
    }

    const captureId = await newSession();
    const photos = [await photo(captureId, 20), await photo(captureId, 200)];
    const answers = await overlap(sessionRow(captureId), photos);
    assert.deepEqual(answers.map((a) => a.status), [201, 201], JSON.stringify(answers));
    const { metadata } = await storedSession(captureId);
    assert.equal(metadata.pipeline.ingest.framesReceived, 2);
    assert.equal(metadata.pipeline.ingest.frameTypeCounts.barcode, 2);
  } finally {
    delete process.env.BOTTLE_CAPTURE_ENABLED;
  }
});

dbTest("a save that meets a delete of the same polish leaves the bottle in the collection (#815)", async () => {
  for (const saver of ["finalize", "answer"]) {
    const { shadeId, captureId } = await scannedSession(`Deleted ${saver}`);
    await db.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'archived')`, [
      users.owner,
      shadeId,
    ]);
    await db.query(
      `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type, options_json, status)
       SELECT capture_session_id, 'candidate_select', '?', 'single_select', $2::jsonb, 'open'
       FROM capture_session WHERE capture_uuid = $1::uuid`,
      [captureId, JSON.stringify([`${shadeId}: x`, "skip"])]
    );
    const questionId = await openQuestionId(captureId);
    const save = saver === "finalize" ? () => finalize(captureId) : () => answer(captureId, { questionId, answer: `${shadeId}:x` });
    const answers = await overlap(
      { sql: `SELECT 1 FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2 FOR UPDATE`, params: [users.owner, shadeId] },
      [() => remove(shadeId), save]
    );
    assert.deepEqual(answers.map((a) => a.status), [200, 200], JSON.stringify(answers));
    assert.equal(answers[1].body.status, "matched");
    assert.deepEqual(await inventory(shadeId), [{ shadeId, quantity: 1, status: "owned" }], saver);
    assert.equal((await storedSession(captureId)).outcome, "added");
  }
});

dbTest("a long text field is refused by start, frame and answer, and nothing is stored (#861)", async () => {
  const long = "x".repeat(201);
  const count = async () => (await db.query(`SELECT count(*)::int AS n FROM capture_session WHERE user_id = $1`, [users.owner])).rows[0].n;
  const sessions = await count();
  for (const metadata of [{ brand: long }, { shadeName: long }, { gtin: long }, { answers: { brand_shade: { name: long } } }]) {
    assert.equal((await call("capture-start", { body: { metadata } })).status, 400, Object.keys(metadata)[0]);
  }
  assert.equal(await count(), sessions);
  assert.equal((await call("capture-start", { body: { metadata: { brand: long.slice(1) } } })).status, 201);

  const captureId = await newSession({}, { status: "needs_question", question: { key: "brand_shade" } });
  for (const quality of [{ shadeName: long }, { extracted: { brand: long } }]) {
    assert.equal((await (await photo(captureId, 40, quality))()).status, 400);
  }
  const questionId = await openQuestionId(captureId);
  for (const typed of [long, `${BRAND} - ${long}`, { brand: long }]) {
    assert.equal((await answer(captureId, { questionId, answer: typed })).status, 400);
  }
  assert.equal(await openQuestionId(captureId), questionId, "the question stays open");
});

/** Photos already saved with the session, oldest first; `quality(i)` is what was read off each. */
async function savedPhotos(captureId, count, quality = () => ({})) {
  await db.query(
    `WITH image AS (
       INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', $2, 'inline:overlap') RETURNING image_id
     )
     INSERT INTO capture_frame (capture_session_id, image_id, frame_type, quality_json, created_at)
     SELECT cs.capture_session_id, image_id, 'barcode', q.quality, now() - interval '1 hour' + q.n * interval '1 second'
     FROM image, capture_session cs, jsonb_array_elements($3::jsonb) WITH ORDINALITY AS q(quality, n)
     WHERE cs.capture_uuid = $1::uuid`,
    [captureId, users.owner, JSON.stringify(Array.from({ length: count }, (_, i) => quality(i)))]
  );
}

/** What a photo leaves behind: its row, its image, and the slot it takes of the hour. */
async function stored(captureId) {
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM capture_frame JOIN capture_session cs USING (capture_session_id) WHERE cs.capture_uuid = $1::uuid)::int AS frames,
            (SELECT count(*) FROM image_asset WHERE owner_type = 'user' AND owner_id = $2)::int AS images,
            (SELECT count(*) FROM capture_frame_attempt WHERE user_id = $2)::int AS slots`,
    [captureId, users.owner]
  );
  return rows[0];
}

const SCAN_FULL = {
  status: 409,
  body: { error: "This scan can't take any more photos. Start a new scan to keep going.", code: "capture_session_full" },
};

dbTest("a scan takes 30 photos, and the next is refused before any work with nothing stored (#870)", async () => {
  const captureId = await newSession();
  await savedPhotos(captureId, 29);
  assert.equal((await (await photo(captureId, 50))()).status, 201, "the 30th");
  const before = await stored(captureId);
  assert.equal(before.frames, 30);

  assert.deepEqual(await (await photo(captureId, 51))(), SCAN_FULL);
  // Not looked at: bytes that are no photo get the same answer, not the 400 of a failed decode.
  const junk = { frameType: "label", imageBlobUrl: `data:image/png;base64,${Buffer.from("junk").toString("base64")}` };
  assert.deepEqual(await call("capture-frame", { params: { captureId }, body: junk }), SCAN_FULL);
  // Nor is an image the caller already has a way round it.
  const { rows } = await db.query(`SELECT image_id::int AS id FROM image_asset WHERE owner_type = 'user' AND owner_id = $1 LIMIT 1`, [users.owner]);
  const attach = { frameType: "label", imageId: rows[0].id };
  assert.deepEqual(await call("capture-frame", { params: { captureId }, body: attach }), SCAN_FULL);
  assert.deepEqual(await stored(captureId), before);

  assert.equal((await (await photo(await newSession(), 52))()).status, 201, "a new scan takes photos");
});

dbTest("of two photos that arrive together for the last place, one is saved (#870)", async () => {
  const captureId = await newSession();
  await savedPhotos(captureId, 29);
  const before = await stored(captureId);
  const answers = await overlap(sessionRow(captureId), [await photo(captureId, 60), await photo(captureId, 160)]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [201, 409], JSON.stringify(answers));
  assert.deepEqual(answers.find((a) => a.status === 409), SCAN_FULL);
  const after = await stored(captureId);
  assert.deepEqual([after.frames, after.images], [30, before.images + 1]);
  assert.equal((await storedSession(captureId)).metadata.pipeline.ingest.framesReceived, 1);
});

dbTest("a scan with every photo sent three times stays under the limit (#870)", async () => {
  const started = await call("capture-start", { body: {} });
  const { captureId, guidanceConfig } = started.body;
  const sends = guidanceConfig.maxFrames * 3;
  for (let i = 0; i < sends; i += 1) {
    assert.equal((await (await photo(captureId, 10 + i))()).status, 201, `photo ${i + 1}`);
  }
  assert.equal((await stored(captureId)).frames, sends);
});

dbTest("a scan that already has more photos is matched on its newest 30 (#870)", async () => {
  const shadeId = await catalogShade("Newest");
  const gtin = nextGtin();
  await linkCatalogBarcode(db, shadeId, gtin);
  const matchedWith = async (count) => {
    const captureId = await newSession();
    await savedPhotos(captureId, count, (i) => (i === 0 ? { gtin, barcodeFormat: "ean_13" } : {}));
    const checked = await call("capture-check", { params: { captureId } });
    assert.equal(checked.status, 200, JSON.stringify(checked));
    return checked.body.outcome;
  };
  assert.equal(await matchedWith(30), "matched", "the oldest of 30 still counts");
  assert.notEqual(await matchedWith(31), "matched", "the oldest of 31 is not read");
});

dbTest("another user's session is not found on any of the routes, and nothing is written", async () => {
  const { shadeId, captureId } = await scannedSession("Foreign");
  const asks = await newSession({}, { status: "needs_question", question: { key: "candidate_select" } });
  const questionId = await openQuestionId(asks);
  const unknown = randomUUID();
  const notFound = { status: 404, body: { error: "Capture session not found" } };
  const name = `Foreign create ${RUN_ID}`;
  for (const [foreign, pickFrom] of [[captureId, asks], [unknown, unknown]]) {
    assert.deepEqual(await finalize(foreign, "other"), notFound);
    assert.deepEqual(await answer(pickFrom, { questionId, answer: `${shadeId}:x` }, "other"), notFound);
    assert.deepEqual(await create({ brand: BRAND, name, captureId: foreign }, "other"), notFound);
    assert.deepEqual(await put(shadeId, { status: "owned", captureId: foreign }, "other"), notFound);
  }
  // The same once the owner has saved from it: the saved polish is not shown either.
  await finalize(captureId);
  assert.deepEqual(await finalize(captureId, "other"), notFound);
  assert.deepEqual(await create({ brand: BRAND, name, captureId }, "other"), notFound);
  const { rows } = await db.query(
    `SELECT (SELECT count(*) FROM user_inventory_item WHERE user_id = $1)::int AS items,
            (SELECT count(*) FROM shade WHERE created_by_user_id = $1)::int AS shades`,
    [users.other]
  );
  assert.deepEqual(rows[0], { items: 0, shades: 0 });
});
