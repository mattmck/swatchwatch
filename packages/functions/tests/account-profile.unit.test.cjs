// `GET` / `PATCH /api/account` (#701): the signed-in user's own name and email.
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

process.env.AUTH_DEV_BYPASS = "true";
delete process.env.REDIS_URL;

const USER = 7;
let users;
let statements;

async function fakeQuery(text, params = []) {
  statements.push({ text, params });
  const row = users.get(params[0]);
  if (/^\s*UPDATE app_user SET display_name/.test(text)) {
    if (!row) return { rows: [] };
    row.display_name = params[1];
    return { rows: [{ user_id: String(params[0]), ...row }] };
  }
  if (/SELECT user_id, email, to_jsonb/.test(text)) {
    return { rows: row ? [{ user_id: String(params[0]), ...row }] : [] };
  }
  // The sign-in lookup of dev bypass.
  return { rows: row ? [{ user_id: String(params[0]), external_id: `ext-${params[0]}`, email: row.email, role: "user" }] : [] };
}

const registeredRoutes = {};
const mocks = {
  "@azure/functions": { app: { http: (name, opts) => (registeredRoutes[name] = opts), storageQueue() {}, timer() {} } },
  "../lib/db": { query: fakeQuery, transaction: async () => assert.fail("no transaction expected") },
  [path.resolve(__dirname, "../dist/lib/db.js")]: { query: fakeQuery },
};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return mocks[request] ? request : originalResolve.call(this, request, ...rest);
};
for (const [id, exports] of Object.entries(mocks)) require.cache[id] = { id, filename: id, loaded: true, exports };

require("../dist/functions/account");

function call(method, { userId = USER, body } = {}) {
  const headers = new Map(userId === null ? [] : [["authorization", `Bearer dev:${userId}`]]);
  return registeredRoutes.account.handler(
    {
      method,
      url: "http://localhost:7071/api/account",
      headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
      params: {},
      // A client naming someone else must change nothing.
      query: new URLSearchParams("userId=8"),
      json: async () => {
        if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    },
    { log() {}, warn() {}, error() {}, invocationId: "test" }
  );
}

beforeEach(() => {
  users = new Map([
    [7, { email: "ada@example.com", display_name: null }],
    [8, { email: "bo@example.com", display_name: "Bo" }],
  ]);
  statements = [];
});

describe("GET /api/account", () => {
  it("answers the caller's own profile, with no name until one is stored", async () => {
    const res = await call("GET");
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: null });
    assert.equal(res.headers["Cache-Control"], "no-store");
  });

  it("never answers a placeholder as a name", async () => {
    users.get(7).display_name = "unknown";
    assert.equal((await call("GET")).jsonBody.displayName, null);
  });

  it("requires sign-in", async () => {
    assert.equal((await call("GET", { userId: null })).status, 401);
    assert.equal(statements.length, 0);
  });
});

describe("PATCH /api/account", () => {
  it("stores the tidied name on the caller's row only, whatever the body says", async () => {
    const res = await call("PATCH", { body: { displayName: "  Ada   Lovelace ", userId: 8, email: "x@example.com" } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: "Ada Lovelace" });
    assert.equal(users.get(8).display_name, "Bo");
    assert.equal(users.get(7).email, "ada@example.com");
    const update = statements.find((s) => s.text.startsWith("UPDATE app_user SET display_name"));
    assert.deepEqual(update.params, [7, "Ada Lovelace"]);
  });

  it("refuses a missing or unusable name and writes nothing", async () => {
    for (const body of [undefined, {}, { displayName: "" }, { displayName: "unknown" }, { displayName: "a@b.co" }, { displayName: 5 }]) {
      const res = await call("PATCH", { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.jsonBody.code, "invalid_name");
    }
    assert.equal(users.get(7).display_name, null);
  });

  it("requires sign-in", async () => {
    assert.equal((await call("PATCH", { userId: null, body: { displayName: "Ada" } })).status, 401);
    assert.equal(statements.length, 0);
  });
});

describe("any other method", () => {
  it("is refused rather than treated as a deletion", async () => {
    const res = await call("patch", { body: { confirm: "DELETE" } });
    assert.equal(res.status, 405);
  });
});
