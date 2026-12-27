/**
 * User-facing features (#969) against a live local host: `GET /api/config/flags` and the admin
 * routes. Changes the shared `feature_flag` rows and puts back what it found.
 *
 * The merge case needs the host's Postgres (PG* / DATABASE_URL, missing values filled from
 * local.settings.json) to create its own people.
 *
 * Skips when the host cannot be reached or a feature is forced on by an app setting, unless
 * E2E_REQUIRE_HOST=true (CI's "API E2E" job).
 *
 * Run: node --test tests/feature-flags.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { USER_FEATURE_NAMES } = require("swatchwatch-shared");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const USER = "dev:1";
const USER_ID = 1;
const ADMIN = "dev:2";
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";

async function api(path, { method = "GET", token, body } = {}) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  return { status: response.status, headers: response.headers, json: await response.json().catch(() => null) };
}

const listFeatures = () => api("/feature-flags-admin", { token: ADMIN });
const put = (name, body, token = ADMIN) => api(`/feature-flags-admin/${name}`, { method: "PUT", token, body });
const seesLooks = async (token) => (await api("/config/flags", { token })).json.features.looks;

let original = null;
let unavailable = null;

async function ready(t) {
  if (!original && !unavailable) {
    const listed = await listFeatures().catch((error) => ({ status: 0, error }));
    if (listed.status !== 200) unavailable = `GET ${BASE}/feature-flags-admin answered ${listed.status || listed.error}`;
    else if (listed.json.features.some((feature) => feature.forcedOn)) unavailable = "a FEATURE_*_ENABLED setting forces a feature on";
    else original = listed.json.features;
  }
  if (!unavailable) return true;
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
  t.skip(unavailable);
  return false;
}

after(async () => {
  const looks = original?.find((feature) => feature.name === "looks");
  if (!looks) return;
  const restored = await put("looks", {
    enabled: looks.enabled,
    audience: looks.audience,
    userIds: looks.users.map((user) => user.userId),
  });
  assert.equal(restored.status, 200, `the original settings were not restored: ${JSON.stringify(restored.json)}`);
});

test("the flags answer signed out, with every feature, and are never cached", async (t) => {
  if (!(await ready(t))) return;
  const { status, headers, json } = await api("/config/flags");
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(json.features).sort(), [...USER_FEATURE_NAMES].sort());
  assert.ok(Object.values(json.features).every((on) => typeof on === "boolean"));
  assert.equal("featuresUnavailable" in json, false);
  assert.equal(headers.get("cache-control"), "no-store");
});

test("a switch and each audience decide who sees a feature, at once on the same host", async (t) => {
  if (!(await ready(t))) return;
  const seen = async () => ({ nobody: await seesLooks(), user: await seesLooks(USER), admin: await seesLooks(ADMIN) });

  assert.equal((await put("looks", { enabled: true, audience: "everyone", userIds: [] })).status, 200);
  assert.deepEqual(await seen(), { nobody: true, user: true, admin: true });
  await put("looks", { audience: "admins" });
  assert.deepEqual(await seen(), { nobody: false, user: false, admin: true });
  await put("looks", { audience: "users" });
  assert.deepEqual(await seen(), { nobody: false, user: false, admin: false });

  const listed = await put("looks", { userIds: [USER_ID] });
  assert.deepEqual(listed.json.users.map((user) => user.userId), [USER_ID]);
  assert.ok(listed.json.updatedAt);
  assert.ok(listed.json.updatedBy);
  assert.deepEqual(await seen(), { nobody: false, user: true, admin: false });

  await put("looks", { enabled: false, audience: "everyone" });
  assert.deepEqual(await seen(), { nobody: false, user: false, admin: false });
  assert.equal(await seesLooks("not-a-token"), false, "a refused token still gets an answer");
});

test("a caller who is not an admin is refused and changes nothing", async (t) => {
  if (!(await ready(t))) return;
  const before = (await listFeatures()).json;
  for (const [token, status] of [[null, 401], [USER, 403]]) {
    assert.equal((await api("/feature-flags-admin", { token })).status, status);
    assert.equal((await put("looks", { enabled: true }, token)).status, status);
  }
  assert.deepEqual((await listFeatures()).json, before);
});

test("a change that makes no sense is refused", async (t) => {
  if (!(await ready(t))) return;
  assert.equal((await put("nope", { enabled: true })).status, 404);
  assert.equal((await put("looks", { enabled: "true" })).status, 400);
  assert.equal((await put("looks", { audience: "friends" })).status, 400);
  const missing = await put("looks", { userIds: [999_999_999] });
  assert.equal(missing.status, 400);
  assert.match(missing.json.error, /999999999/);
});

async function withDatabase(run) {
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    // CI has only the environment.
  }
  const pick = (key) => process.env[key] || saved[key] || undefined;
  const { Client } = require("pg");
  const db = new Client(
    process.env.DATABASE_URL
      ? { connectionString: process.env.DATABASE_URL }
      : {
          host: pick("PGHOST"),
          port: Number(pick("PGPORT") ?? 5432),
          database: pick("PGDATABASE"),
          user: pick("PGUSER"),
          password: pick("PGPASSWORD"),
          connectionTimeoutMillis: 5000,
        }
  );
  await db.connect();
  try {
    return await run(db);
  } finally {
    await db.end();
  }
}

test("merging accounts moves their place on a list, and a list with a gone account can be repaired", async (t) => {
  if (!(await ready(t))) return;
  await withDatabase(async (db) => {
    const created = await db.query(
      `INSERT INTO app_user (external_id)
       SELECT 'e2e-feature-flags-' || gen_random_uuid() FROM generate_series(1, 3)
       RETURNING user_id::text AS id`
    );
    const [kept, duplicate, gone] = created.rows.map((row) => Number(row.id)).sort((a, b) => a - b);
    const listed = async () =>
      (await listFeatures()).json.features.find((feature) => feature.name === "looks").users.map((user) => user.userId);
    const merge = (sourceUserId, targetUserId) =>
      api("/users-admin/merge", { method: "POST", token: ADMIN, body: { sourceUserId, targetUserId } });
    try {
      await put("looks", { enabled: true, audience: "users", userIds: [USER_ID, duplicate] });
      assert.equal(await seesLooks(`dev:${kept}`), false);
      assert.equal((await merge(duplicate, kept)).status, 200);
      assert.deepEqual(await listed(), [USER_ID, kept]);
      assert.equal(await seesLooks(`dev:${kept}`), true, "at once on the same host");

      // Both on the list: the kept one is there once.
      await put("looks", { userIds: [USER_ID, kept, gone] });
      assert.equal((await merge(gone, kept)).status, 200);
      assert.deepEqual(await listed(), [USER_ID, kept]);

      // An id left behind some other way does not lock the list.
      await db.query(`UPDATE feature_flag SET user_ids = $1::bigint[] WHERE name = 'looks'`, [[USER_ID, kept, gone]]);
      const saved = await put("looks", { userIds: [USER_ID, gone] });
      assert.equal(saved.status, 200);
      assert.deepEqual(await listed(), [USER_ID]);
      assert.equal((await put("looks", { userIds: [USER_ID, gone] })).status, 400, "no longer on the list");
    } finally {
      try {
        assert.equal((await put("looks", { userIds: [] })).status, 200);
      } finally {
        await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [[kept, duplicate, gone]]);
      }
    }
  });
});

test("a save waits for an account that is being deleted, and then refuses it", async (t) => {
  if (!(await ready(t))) return;
  await withDatabase(async (db) => {
    const created = await db.query(
      `INSERT INTO app_user (external_id) VALUES ('e2e-feature-flags-' || gen_random_uuid()) RETURNING user_id::text AS id`
    );
    const leaving = Number(created.rows[0].id);
    try {
      await db.query("BEGIN");
      await db.query(`SELECT 1 FROM app_user WHERE user_id = $1 FOR UPDATE`, [leaving]);
      const saving = put("looks", { userIds: [leaving] });
      await new Promise((resolve) => setTimeout(resolve, 500));
      await db.query(`DELETE FROM app_user WHERE user_id = $1`, [leaving]);
      await db.query("COMMIT");
      assert.equal((await saving).status, 400);
    } finally {
      await db.query("ROLLBACK");
      await db.query(`DELETE FROM app_user WHERE user_id = $1`, [leaving]);
    }
  });
});

test("the browser may call the admin routes", async (t) => {
  if (!(await ready(t))) return;
  const response = await fetch(`${BASE}/feature-flags-admin/looks`, {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:3000", "Access-Control-Request-Method": "PUT" },
  });
  assert.equal(response.status, 204);
  assert.match(response.headers.get("access-control-allow-methods") ?? "", /PUT/);
});
