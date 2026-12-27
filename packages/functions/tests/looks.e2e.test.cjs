/**
 * Saved looks (`GET/POST/PATCH/DELETE /api/looks`, #992) against a live local host and its Postgres: two new
 * people save looks; neither can read, change, replace or delete the other's, and a full account
 * loses nothing unless its owner names the look to replace.
 *
 * Creates the two people directly (as a first sign-in does; their tokens are `dev:<user_id>`) and
 * removes them at the end. Share links are written as rows, since sharing is off on CI's host; the
 * public page's side is checked only where the host has sharing on.
 *
 * Skips when the host or Postgres (PG* / DATABASE_URL, missing values filled from
 * local.settings.json) cannot be reached, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job).
 *
 * Run: node --test tests/looks.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const LIMIT = 30;

let db = null;
let unavailable = null;
const people = [];

function pgConfig() {
  if (process.env.DATABASE_URL) return { connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 };
  let values = {};
  try {
    values = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
  } catch {
    values = {};
  }
  const pick = (key) => process.env[key] || values[key] || undefined;
  return {
    host: pick("PGHOST"),
    port: pick("PGPORT") ? Number(pick("PGPORT")) : undefined,
    database: pick("PGDATABASE"),
    user: pick("PGUSER"),
    password: pick("PGPASSWORD"),
    connectionTimeoutMillis: 5000,
  };
}

async function looksApi(userId, { method = "GET", query = "", body } = {}) {
  const response = await fetch(`${BASE}/looks${query}`, {
    method,
    headers: {
      ...(userId ? { Authorization: `Bearer dev:${userId}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  return { status: response.status, json: text ? JSON.parse(text) : null };
}

const keyOf = (n) => `office-neutral:${n},-`;
const param = (n, more = "") => `?replace=${encodeURIComponent(keyOf(n))}${more}`;

function look(n, name = `Look ${n}`) {
  return {
    id: keyOf(n),
    templateId: "office-neutral",
    name,
    vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: false },
    steps: [
      { role: "base", label: "Base", hex: "#E8D5C4", source: "owned", shadeId: String(n), brand: "Essie", name: "Ballet Slippers" },
      { role: "accent", label: "Accent nail", hex: "#A8846A", source: "template" },
    ],
  };
}

async function person(label) {
  const externalId = `e2e-looks-${RUN_ID}-${label}`;
  const created = await db.query(`INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`, [externalId]);
  const id = Number(created.rows[0].id);
  people.push(id);
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [id, externalId]);
  return id;
}

const names = async (userId) => (await looksApi(userId)).json.looks.map((l) => l.name);
const save = (userId, n, name) => looksApi(userId, { method: "POST", body: look(n, name) });

before(async () => {
  try {
    const { Client } = require("pg");
    const client = new Client(pgConfig());
    await client.connect();
    db = client;
  } catch (error) {
    unavailable = `Postgres is not reachable (${error.message})`;
    return;
  }
  const host = await looksApi(null).catch((error) => ({ status: 0, error }));
  if (host.status !== 401) unavailable = `GET ${BASE}/looks without a token answered ${host.status || host.error}, not 401`;
});

after(async () => {
  if (!db) return;
  // Looks and share links go with them (ON DELETE CASCADE where there is one, by hand where not).
  for (const table of ["look_share", "user_look", "user_external_identities", "app_user"]) {
    await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1::bigint[])`, [people]);
  }
  await db.end();
});

function ready(t) {
  if (!unavailable) return true;
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
  t.skip(unavailable);
  return false;
}

test("every verb needs a sign-in", async (t) => {
  if (!ready(t)) return;
  assert.equal((await looksApi(null, { method: "POST", body: look(1) })).status, 401);
  assert.equal((await looksApi(null, { method: "DELETE", query: `?key=${encodeURIComponent(keyOf(1))}` })).status, 401);
});

test("a person reads, changes and deletes only their own looks", async (t) => {
  if (!ready(t)) return;
  const ada = await person("ada");
  const bea = await person("bea");
  assert.equal((await save(ada, 1, "Ada's")).status, 201);
  assert.equal((await save(ada, 2, "Ada's second")).status, 201);

  assert.deepEqual(await names(bea), []);
  // The same key is Bea's own look, not a change to Ada's.
  assert.equal((await save(bea, 1, "Bea's")).status, 201);
  assert.deepEqual(await names(ada), ["Ada's second", "Ada's"]);
  assert.deepEqual(await names(bea), ["Bea's"]);

  const notHers = await looksApi(bea, { method: "DELETE", query: `?key=${encodeURIComponent(keyOf(2))}` });
  assert.equal(notHers.status, 404);
  const hers = await looksApi(bea, { method: "DELETE", query: `?key=${encodeURIComponent(keyOf(1))}` });
  assert.equal(hers.status, 204);
  assert.deepEqual(await names(bea), []);
  assert.deepEqual(await names(ada), ["Ada's second", "Ada's"]);
});

test("a look is named by its owner only, and the name never reaches its public page", async (t) => {
  if (!ready(t)) return;
  const ada = await person("name-ada");
  const bea = await person("name-bea");
  const rename = (userId, name) => looksApi(userId, { method: "PATCH", body: { id: keyOf(1), name } });
  assert.equal((await looksApi(null, { method: "PATCH", body: { id: keyOf(1), name: "x" } })).status, 401);
  await save(ada, 1, "Office Neutral");
  assert.equal((await rename(bea, "Bea was here")).status, 404);
  const renamed = await rename(ada, "  Court   date ");
  assert.equal(renamed.status, 200);
  assert.deepEqual([renamed.json.id, renamed.json.name], [keyOf(1), "Court date"]);
  assert.equal((await rename(ada, "x".repeat(61))).status, 400);
  // Saving it again from its card, which knows only the template's name, keeps hers.
  assert.equal((await save(ada, 1, "Office Neutral")).json.name, "Court date");
  assert.deepEqual(await names(ada), ["Court date"]);

  const { flags } = await (await fetch(`${BASE}/config/flags`)).json();
  if (!flags.shareableLooks) return;
  const shared = await fetch(`${BASE}/look-share`, {
    method: "POST",
    headers: { Authorization: `Bearer dev:${ada}`, "Content-Type": "application/json" },
    body: JSON.stringify({ lookKey: keyOf(1) }),
  });
  const { token } = await shared.json();
  const page = await fetch(`${BASE}/shared-look`, { method: "POST", body: JSON.stringify({ token }) });
  assert.equal(page.status, 200);
  assert.doesNotMatch(await page.text(), /Court/);
});

test("a full account loses nothing unless its owner names the look, and its share link", async (t) => {
  if (!ready(t)) return;
  const ada = await person("full-ada");
  const bea = await person("full-bea");
  for (let n = 1; n <= LIMIT; n++) assert.equal((await save(ada, n)).status, 201);
  assert.equal((await save(bea, 500, "Bea's")).status, 201);
  await db.query(
    `INSERT INTO look_share (user_look_id, user_id, token_hash, token_salt)
     SELECT user_look_id, user_id, md5($3) || md5($3), substr(md5($3), 1, 22) FROM user_look WHERE user_id = $1 AND look_key = $2`,
    [ada, keyOf(1), RUN_ID]
  );

  const full = await save(ada, 99);
  assert.equal(full.status, 409);
  assert.equal(full.json.code, "saved_looks_full");
  assert.equal(full.json.looks.length, LIMIT);
  assert.deepEqual(full.json.looks.slice(0, 2).map((l) => [l.id, l.shared]), [[keyOf(1), true], [keyOf(2), false]]);
  assert.ok(!full.json.looks.some((l) => l.name === "Bea's"));

  // Bea's look cannot make room, and stays.
  assert.equal((await looksApi(ada, { method: "POST", query: param(500), body: look(99) })).status, 409);
  assert.deepEqual(await names(bea), ["Bea's"]);

  const shared = await looksApi(ada, { method: "POST", query: param(1), body: look(99) });
  assert.equal(shared.status, 409);
  assert.equal(shared.json.code, "saved_look_shared");
  assert.equal((await names(ada)).length, LIMIT);

  assert.equal((await save(ada, 5, "Again")).status, 201, "saving a look again needs no room");
  assert.equal((await looksApi(ada, { method: "POST", query: param(2), body: look(99) })).status, 201);
  let now = await names(ada);
  assert.equal(now.length, LIMIT);
  assert.ok(now.includes("Look 1") && now.includes("Look 99") && !now.includes("Look 2"));

  assert.equal((await looksApi(ada, { method: "POST", query: param(1, "&endShare=1"), body: look(98) })).status, 201);
  now = await names(ada);
  assert.equal(now.length, LIMIT);
  assert.ok(!now.includes("Look 1"));
  const links = await db.query(`SELECT count(*)::int AS n FROM look_share WHERE user_id = $1`, [ada]);
  assert.equal(links.rows[0].n, 0);
});

test("a link ended by a replacement stops answering", async (t) => {
  if (!ready(t)) return;
  const { flags } = await (await fetch(`${BASE}/config/flags`)).json();
  if (!flags.shareableLooks) return t.skip("SHAREABLE_LOOKS_ENABLED is off on this host");
  const ada = await person("link");
  for (let n = 1; n <= LIMIT; n++) await save(ada, n);
  const shared = await fetch(`${BASE}/look-share`, {
    method: "POST",
    headers: { Authorization: `Bearer dev:${ada}`, "Content-Type": "application/json" },
    body: JSON.stringify({ lookKey: keyOf(1) }),
  });
  assert.equal(shared.status, 200);
  const { token } = await shared.json();
  const visit = async () => (await fetch(`${BASE}/shared-look`, { method: "POST", body: JSON.stringify({ token }) })).status;
  assert.equal(await visit(), 200);
  assert.equal((await looksApi(ada, { method: "POST", query: param(1), body: look(99) })).status, 409);
  assert.equal(await visit(), 200, "refused, so the link still works");
  assert.equal((await looksApi(ada, { method: "POST", query: param(1, "&endShare=1"), body: look(99) })).status, 201);
  assert.equal(await visit(), 404);
});

test("two saves at once cannot both take the last place", async (t) => {
  if (!ready(t)) return;
  const ada = await person("race");
  for (let n = 1; n < LIMIT; n++) await save(ada, n);
  const both = await Promise.all([save(ada, 98), save(ada, 99)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
  assert.equal((await names(ada)).length, LIMIT);
});
