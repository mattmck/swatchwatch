/**
 * User-facing features (#969) against a live local host: `GET /api/config/flags` and the admin
 * routes. Changes the shared `feature_flag` rows and puts back what it found.
 *
 * Skips when the host cannot be reached or a feature is forced on by an app setting, unless
 * E2E_REQUIRE_HOST=true (CI's "API E2E" job).
 *
 * Run: node --test tests/feature-flags.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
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
  await put("looks", { enabled: looks.enabled, audience: looks.audience, userIds: looks.users.map((user) => user.userId) });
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

test("the browser may call the admin routes", async (t) => {
  if (!(await ready(t))) return;
  const response = await fetch(`${BASE}/feature-flags-admin/looks`, {
    method: "OPTIONS",
    headers: { Origin: "http://localhost:3000", "Access-Control-Request-Method": "PUT" },
  });
  assert.equal(response.status, 204);
  assert.match(response.headers.get("access-control-allow-methods") ?? "", /PUT/);
});
