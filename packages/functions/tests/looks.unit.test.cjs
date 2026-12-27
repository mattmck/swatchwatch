/**
 * Saved looks (`GET/POST/PATCH/DELETE /api/looks`) unit tests. No database: the handler module loads from
 * dist/ with `@azure/functions`, `jose` and `../lib/db` swapped via require interception (same
 * approach as wishlist-share.unit.test.cjs). The fake DB honours `user_id = $n` predicates, so a
 * statement that dropped the user scope would visibly read or delete another user's looks.
 *
 * Users: OWNER = 1, OTHER = 2 (dev-bypass tokens `Bearer dev:<id>`).
 */
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

process.env.AUTH_DEV_BYPASS = "true";
delete process.env.WEBSITE_INSTANCE_ID;
delete process.env.WEBSITE_HOSTNAME;
delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const OWNER = 1;
const OTHER = 2;
const USERS = {
  [OWNER]: { user_id: OWNER, external_id: "ext-owner", email: "owner@test.dev", role: "user" },
  [OTHER]: { user_id: OTHER, external_id: "ext-other", email: "other@test.dev", role: "user" },
};

// ---------------------------------------------------------------------------
// Fake DB
// ---------------------------------------------------------------------------

let sqlCalls = [];
/** user_look rows: { id, userId, key, templateId, name, vibe, steps, savedAt, shared } */
let rows = [];
let nextId = 1;
let clock = 0;

function resetDb() {
  sqlCalls = [];
  rows = [];
  nextId = 1;
  clock = Date.parse("2026-10-18T00:00:00Z");
}

function nowIso() {
  clock += 1000;
  return new Date(clock).toISOString();
}

/** The single user id a statement is scoped to, or undefined (unscoped = sees everyone). */
function boundUserId(sql, params) {
  const values = new Set(
    [...String(sql).matchAll(/\buser_id\s*=\s*\$(\d+)/gi)].map((m) => Number(params[Number(m[1]) - 1]))
  );
  return values.size === 1 ? [...values][0] : undefined;
}

function out(row) {
  const { count = null, lastOn = null } = row.worn ?? {};
  return { id: row.key, templateId: row.templateId, name: row.name, vibe: row.vibe, steps: row.steps, savedAt: new Date(row.savedAt), wornCount: count, lastWornOn: lastOn };
}

function newestFirst(a, b) {
  return b.savedAt.localeCompare(a.savedAt) || b.id - a.id;
}

async function fakeQuery(sql, params = []) {
  const text = String(sql);
  sqlCalls.push({ sql: text, params });

  if (/FROM\s+app_user/i.test(text) && /WHERE\s+user_id\s*=\s*\$1/i.test(text)) {
    const user = USERS[Number(params[0])];
    return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
  }

  if (!/user_look/i.test(text)) return { rows: [], rowCount: 0 };
  const userId = boundUserId(text, params);
  const scoped = () => rows.filter((r) => userId === undefined || r.userId === userId);

  if (/^\s*INSERT/i.test(text)) {
    const [uid, key, templateId, name, vibe, steps] = params;
    let row = rows.find((r) => r.userId === Number(uid) && r.key === key);
    if (row) {
      if (/name\s*=\s*EXCLUDED/.test(text)) row.name = name;
      Object.assign(row, { templateId, vibe: JSON.parse(vibe), steps: JSON.parse(steps), savedAt: nowIso() });
    } else {
      row = { id: nextId++, userId: Number(uid), key, templateId, name, vibe: JSON.parse(vibe), steps: JSON.parse(steps), savedAt: nowIso() };
      rows.push(row);
    }
    return { rows: [], rowCount: 1 };
  }
  if (/^\s*UPDATE/i.test(text)) {
    const own = scoped().filter((r) => r.key === params[1]);
    for (const row of own) row.name = params[2];
    return { rows: [], rowCount: own.length };
  }
  if (/^\s*DELETE/i.test(text)) {
    const before = rows.length;
    rows = rows.filter((r) => !((userId === undefined || r.userId === userId) && r.key === params[1]));
    return { rows: [], rowCount: before - rows.length };
  }
  if (/look_share/i.test(text)) {
    // What a save could replace, oldest first.
    const options = scoped().sort(newestFirst).reverse();
    return {
      rows: options.map((r) => ({ id: r.key, name: r.name, savedAt: new Date(r.savedAt), shared: Boolean(r.shared) })),
      rowCount: options.length,
    };
  }
  // SELECT
  const one = /look_key = \$2/.test(text) ? (r) => r.key === params[1] : () => true;
  const list = scoped().filter(one).sort(newestFirst).map(out);
  return { rows: list, rowCount: list.length };
}

// ---------------------------------------------------------------------------
// Module mocking
// ---------------------------------------------------------------------------

const registeredRoutes = {};
const mockModules = {};
const originalResolve = Module._resolveFilename;
function registerMock(id, exports) {
  mockModules[id] = exports;
}
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};

registerMock("@azure/functions", {
  app: {
    http: (name, opts) => {
      registeredRoutes[name] = opts;
    },
    storageQueue: () => {},
    timer: () => {},
  },
});
registerMock("jose", {
  errors: { JOSEError: class JOSEError extends Error {} },
  createRemoteJWKSet: () => {},
  jwtVerify: async () => {
    throw new Error("JWT validation is not exercised here");
  },
});
const dbMock = {
  query: (sql, params) => fakeQuery(sql, params),
  transaction: async (cb) => cb({ query: (sql, params) => fakeQuery(sql, params) }),
  getPool: () => ({}),
  closePool: async () => {},
};
registerMock(path.resolve(__dirname, "../dist/lib/db.js"), dbMock);
registerMock("../lib/db", dbMock);

for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

require("../dist/functions/looks.js");

after(() => {
  Module._resolveFilename = originalResolve;
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fakeRequest({ method, url, headers = {}, body }) {
  const headerMap = new Map();
  for (const [k, v] of Object.entries(headers)) headerMap.set(k.toLowerCase(), v);
  return {
    method,
    url,
    headers: { get: (name) => headerMap.get(name.toLowerCase()) ?? null },
    params: {},
    query: new URL(url).searchParams,
    text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
  };
}

const context = { log: () => {}, error: () => {}, warn: () => {}, invocationId: "test" };

/** `count` looks of a user, `office-neutral:<first>,-` first (the oldest). */
async function saveMany(userId, count, first = 1) {
  for (let i = first; i < first + count; i++) await call("POST", { userId, body: look("office-neutral", String(i)) });
}

async function call(method, { userId, body, query = "" } = {}) {
  const route = registeredRoutes.looks;
  assert.ok(route, "looks route should be registered");
  const req = fakeRequest({
    method,
    url: `http://localhost:7071/api/looks${query}`,
    headers: userId !== undefined ? { authorization: `Bearer dev:${userId}` } : {},
    body,
  });
  return route.handler(req, context);
}

function look(templateId = "office-neutral", shadeId = "12") {
  const steps = [
    { role: "base", label: "Base", hex: "#E8D5C4", source: "owned", shadeId, brand: "Essie", name: "Ballet Slippers" },
    { role: "accent", label: "Accent nail", hex: "#A8846A", source: "template" },
  ];
  return {
    id: `${templateId}:${shadeId},-`,
    templateId,
    name: "Office Neutral",
    vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: false },
    steps,
  };
}

beforeEach(resetDb);

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("looks route", () => {
  it("registers GET, POST, PATCH, DELETE and OPTIONS on /api/looks", () => {
    assert.deepEqual([...registeredRoutes.looks.methods].sort(), ["DELETE", "GET", "OPTIONS", "PATCH", "POST"]);
    assert.equal(registeredRoutes.looks.route, "looks");
  });

  it("requires authentication for every method", async () => {
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      const res = await call(method, { body: look(), query: "?key=x" });
      assert.equal(res.status, 401, method);
    }
  });
});

describe("POST /api/looks", () => {
  it("saves a look and returns it with savedAt", async () => {
    const res = await call("POST", { userId: OWNER, body: look() });
    assert.equal(res.status, 201);
    assert.equal(res.jsonBody.id, "office-neutral:12,-");
    assert.match(res.jsonBody.savedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].userId, OWNER);
  });

  it("upserts the same look key instead of duplicating it, and keeps the name its owner gave it", async () => {
    await call("POST", { userId: OWNER, body: { ...look(), name: "Interview nails" } });
    const again = await call("POST", { userId: OWNER, body: look() });
    assert.equal(again.status, 201);
    assert.equal(again.jsonBody.name, "Interview nails");
    assert.equal(rows.length, 1);
  });

  it("rejects malformed bodies with 400", async () => {
    for (const body of ["not json", { ...look(), id: "office-neutral:99,-" }, { ...look(), steps: [] }, [look()]]) {
      const res = await call("POST", { userId: OWNER, body });
      assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
      assert.ok(res.jsonBody.error);
    }
    assert.equal(rows.length, 0);
  });

  it("rejects steps whose JSON would exceed the database byte limit with 400, not a 500", async () => {
    const wide = "€".repeat(160); // 3 bytes each in UTF-8: within the character limits, over the byte budget
    const steps = Array.from({ length: 4 }, (_, i) => ({
      role: "accent", label: "€".repeat(40), hex: "#A8846A", source: "owned", shadeId: String(i + 1), brand: "€".repeat(120), name: wide,
    }));
    const body = { ...look(), steps, id: `office-neutral:${steps.map((s) => s.shadeId).join(",")}` };
    const res = await call("POST", { userId: OWNER, body });
    assert.ok(res.status === 400 || res.status === 413, String(res.status));
    assert.equal(rows.length, 0);
  });

  it("rejects oversized bodies", async () => {
    const res = await call("POST", { userId: OWNER, body: { ...look(), padding: "x".repeat(20_000) } });
    assert.equal(res.status, 413);
  });

  it("stores only validated fields (no client-chosen user id)", async () => {
    await call("POST", { userId: OWNER, body: { ...look(), userId: OTHER } });
    assert.equal(rows[0].userId, OWNER);
    const insert = sqlCalls.find((c) => /^\s*INSERT/i.test(c.sql));
    assert.equal(insert.params[0], OWNER);
  });

  it("refuses a 31st look instead of dropping one, and says what could be replaced", async () => {
    await call("POST", { userId: OTHER, body: look("milk-bath", "7") });
    await saveMany(OWNER, 30);
    rows.find((r) => r.key === "office-neutral:2,-").shared = true;
    const res = await call("POST", { userId: OWNER, body: look("office-neutral", "99") });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "saved_looks_full");
    assert.equal(res.jsonBody.looks.length, 30);
    assert.deepEqual(
      res.jsonBody.looks.slice(0, 2).map((l) => [l.id, l.shared]),
      [["office-neutral:1,-", false], ["office-neutral:2,-", true]]
    );
    assert.ok(!res.jsonBody.looks.some((l) => l.id === "milk-bath:7,-"), "only the caller's own looks");
    assert.equal(rows.length, 31, "nothing was saved or removed");
  });

  it("replaces the look the caller chose, and only that one", async () => {
    await saveMany(OWNER, 30);
    const query = `?replace=${encodeURIComponent("office-neutral:5,-")}`;
    const res = await call("POST", { userId: OWNER, body: look("office-neutral", "99"), query });
    assert.equal(res.status, 201);
    const keys = rows.map((r) => r.key);
    assert.equal(keys.length, 30);
    assert.ok(!keys.includes("office-neutral:5,-") && keys.includes("office-neutral:1,-") && keys.includes("office-neutral:99,-"));
  });

  it("replaces a look with a share link only when the caller says to end it", async () => {
    await saveMany(OWNER, 30);
    rows.find((r) => r.key === "office-neutral:5,-").shared = true;
    const query = `?replace=${encodeURIComponent("office-neutral:5,-")}`;
    const res = await call("POST", { userId: OWNER, body: look("office-neutral", "99"), query });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "saved_look_shared");
    assert.ok(rows.some((r) => r.key === "office-neutral:5,-"));
    const chosen = await call("POST", { userId: OWNER, body: look("office-neutral", "99"), query: `${query}&endShare=1` });
    assert.equal(chosen.status, 201);
    assert.ok(!rows.some((r) => r.key === "office-neutral:5,-"));
  });

  it("cannot replace another user's look", async () => {
    await saveMany(OWNER, 30);
    await call("POST", { userId: OTHER, body: look("milk-bath", "7") });
    const query = `?replace=${encodeURIComponent("milk-bath:7,-")}`;
    const res = await call("POST", { userId: OWNER, body: look("office-neutral", "99"), query });
    assert.equal(res.status, 409);
    assert.equal(rows.length, 31);
  });

  it("removes nothing while there is room, whatever the request asks to replace", async () => {
    await saveMany(OWNER, 2);
    const query = `?replace=${encodeURIComponent("office-neutral:1,-")}`;
    assert.equal((await call("POST", { userId: OWNER, body: look("office-neutral", "3"), query })).status, 201);
    assert.equal(rows.length, 3);
  });

  it("an account a merge brought over 30 keeps and lists its looks; a save replaces one (#724)", async () => {
    await saveMany(OWNER, 30);
    await saveMany(OTHER, 15, 31);
    for (const row of rows) row.userId = OWNER; // what the merge does
    const keys = async () => (await call("GET", { userId: OWNER })).jsonBody.looks.map((l) => l.id);
    assert.equal((await keys()).length, 45);

    await call("POST", { userId: OWNER, body: look("office-neutral", "10") }); // saved already
    assert.equal((await keys()).length, 45, "saving a look again needs no room");

    const query = `?replace=${encodeURIComponent("office-neutral:1,-")}`;
    await call("POST", { userId: OWNER, body: look("office-neutral", "99"), query });
    const after = await keys();
    assert.equal(after.length, 45);
    assert.equal(after[0], "office-neutral:99,-");
    assert.ok(!after.includes("office-neutral:1,-") && after.includes("office-neutral:2,-"));
  });

  it("locks the account before counting, so two saves cannot both count the same looks", async () => {
    await call("POST", { userId: OWNER, body: look() });
    const at = (pattern) => sqlCalls.findIndex((c) => pattern.test(c.sql));
    const lock = at(/FROM app_user WHERE user_id = \$1 FOR NO KEY UPDATE/);
    assert.ok(lock >= 0 && lock < at(/FROM look_share/) && at(/FROM look_share/) < at(/^\s*INSERT/));
  });
});

describe("GET /api/looks", () => {
  it("lists only the caller's looks, newest first", async () => {
    await call("POST", { userId: OWNER, body: look("office-neutral", "1") });
    await call("POST", { userId: OTHER, body: look("milk-bath", "7") });
    await call("POST", { userId: OWNER, body: look("office-neutral", "2") });
    const res = await call("GET", { userId: OWNER });
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody.looks.map((l) => l.id), ["office-neutral:2,-", "office-neutral:1,-"]);
    assert.equal(typeof res.jsonBody.looks[0].savedAt, "string");
    assert.equal(res.jsonBody.looks[0].worn, null);
    rows[0].worn = { count: 2, lastOn: "2026-12-24" };
    assert.deepEqual((await call("GET", { userId: OWNER })).jsonBody.looks[1].worn, { count: 2, lastOn: "2026-12-24" });
    // Every table of the list is the caller's.
    const list = sqlCalls.findLast((c) => /FROM user_look/.test(c.sql)).sql;
    assert.match(list, /FROM manicure m\s+WHERE m\.user_id = \$1/);

    const other = await call("GET", { userId: OTHER });
    assert.deepEqual(other.jsonBody.looks.map((l) => l.id), ["milk-bath:7,-"]);
  });
});

describe("PATCH /api/looks", () => {
  const rename = (userId, name, id = "office-neutral:12,-") => call("PATCH", { userId, body: { id, name } });

  it("names the caller's look in place: same key, same day, one tidy line", async () => {
    await call("POST", { userId: OWNER, body: look() });
    const { savedAt } = rows[0];
    const res = await rename(OWNER, "  Interview\n nails ");
    assert.equal(res.status, 200);
    assert.deepEqual([res.jsonBody.id, res.jsonBody.name, res.jsonBody.savedAt], ["office-neutral:12,-", "Interview nails", savedAt]);
    assert.equal(rows.length, 1);
  });

  it("refuses an empty or long name, a missing id and a body that is no object", async () => {
    await call("POST", { userId: OWNER, body: look() });
    for (const name of ["", "  ", "x".repeat(61), 5, undefined]) assert.equal((await rename(OWNER, name)).status, 400, String(name));
    assert.equal((await rename(OWNER, "x".repeat(60))).status, 200);
    assert.equal((await call("PATCH", { userId: OWNER, body: { name: "x" } })).status, 400);
    for (const body of ["null", "[]", "not json"]) assert.equal((await call("PATCH", { userId: OWNER, body })).status, 400, body);
  });

  it("cannot name another user's look (404, name kept)", async () => {
    await call("POST", { userId: OWNER, body: look() });
    assert.equal((await rename(OTHER, "Mine now")).status, 404);
    assert.equal(rows[0].name, "Office Neutral");
  });
});

describe("DELETE /api/looks?key=", () => {
  it("deletes the caller's look", async () => {
    await call("POST", { userId: OWNER, body: look() });
    const res = await call("DELETE", { userId: OWNER, query: `?key=${encodeURIComponent("office-neutral:12,-")}` });
    assert.equal(res.status, 204);
    assert.equal(rows.length, 0);
  });

  it("cannot delete another user's look (404, row kept)", async () => {
    await call("POST", { userId: OWNER, body: look() });
    const res = await call("DELETE", { userId: OTHER, query: `?key=${encodeURIComponent("office-neutral:12,-")}` });
    assert.equal(res.status, 404);
    assert.equal(rows.length, 1);
  });

  it("requires a key", async () => {
    const res = await call("DELETE", { userId: OWNER });
    assert.equal(res.status, 400);
  });
});
