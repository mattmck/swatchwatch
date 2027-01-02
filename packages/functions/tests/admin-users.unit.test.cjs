/**
 * Admin user management (issue #45): list query parsing + SQL building, PATCH validation and
 * planning, the self-suspension guard, suspension enforcement in withAuth / withAdmin /
 * authenticateRequestReadOnly, and the users-admin handlers (audit row written in the same
 * transaction as the change), including the admin "Delete account" route (#1214). Runs without a
 * database or storage: lib/db and jose are swapped out via require interception (same approach as
 * handlers.unit.test.cjs), and what a delete does after its commit (caches, blobs, telemetry) is
 * recorded.
 */
const { describe, it, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

const registeredRoutes = {};
let queryMock = async () => ({ rows: [] });
const activeRows = (ids) => ids.map((id) => ({ lockedUserId: String(id), isSuspended: false }));
let lockRows = activeRows;
let transactionMock = async (cb) => cb({ query: async () => ({ rows: [] }) });
let jwtPayload = null;

const mockModules = {};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};

const dbMock = {
  query: (...args) => queryMock(...args),
  // The actor/target lock every admin change takes first (#705) is answered here.
  transaction: (cb) =>
    transactionMock((client) =>
      cb({
        ...client,
        query: async (sql, params) =>
          /AS "lockedUserId"/.test(sql) ? { rows: lockRows(params[0]) } : client.query(sql, params),
      })
    ),
  getPool: () => ({}),
  closePool: async () => {},
};
mockModules["@azure/functions"] = {
  app: {
    http: (name, opts) => {
      registeredRoutes[name] = opts;
    },
  },
};
mockModules["jose"] = {
  createRemoteJWKSet: () => () => {},
  jwtVerify: async () => {
    if (!jwtPayload) throw new Error("invalid JWT");
    return { payload: jwtPayload };
  },
};
mockModules["../lib/db"] = dbMock;
mockModules["./db"] = dbMock;
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

// What the delete route does after its commit (#1214), recorded. Each stand-in keeps the rest of
// the real module, and is found both by the handlers (`../lib/x`) and by other lib modules (`./x`).
const afterCommit = { polishInvalidations: [], prefixDeletes: [], blobDeletes: [], events: [], failBlob: false };
function recordLib(name, overrides) {
  const exports = { ...require(`../dist/lib/${name}`), ...overrides };
  for (const id of [`../lib/${name}`, path.resolve(__dirname, `../dist/lib/${name}.js`)]) {
    mockModules[id] = exports;
    require.cache[id] = { id, filename: id, loaded: true, exports };
  }
}
recordLib("polish-cache", {
  invalidatePolishCachesForUser: async (userId) => {
    afterCommit.polishInvalidations.push(userId);
  },
});
recordLib("cache", {
  cacheDeleteByPrefix: async (prefix) => {
    afterCommit.prefixDeletes.push(prefix);
  },
});
recordLib("blob-storage", {
  deleteBlobFromStorageUrl: async (url, options) => {
    assert.deepEqual(options.allowedContainers, ["nail-photos"], "deletes are limited to the user-media container");
    if (afterCommit.failBlob) throw new Error("storage down");
    afterCommit.blobDeletes.push(url);
    return true;
  },
});
recordLib("telemetry", {
  trackEvent: (name, properties) => afterCommit.events.push({ name, properties }),
  trackException: () => {},
});

const lib = require("../dist/lib/admin-users");
const auth = require("../dist/lib/auth");
require("../dist/functions/admin-users");

after(() => {
  Module._resolveFilename = originalResolve;
  for (const id of Object.keys(mockModules)) delete require.cache[id];
});

const ADMIN = 2;
const OTHER = 10;

const savedEnv = {};
beforeEach(() => {
  for (const key of [
    "AUTH_DEV_BYPASS",
    "AZURE_AD_B2C_TENANT",
    "AZURE_AD_B2C_CLIENT_ID",
    "WEBSITE_INSTANCE_ID",
    "WEBSITE_HOSTNAME",
    "AZURE_STORAGE_CONNECTION",
    "SOURCE_IMAGE_CONTAINER",
    "USER_MEDIA_CONTAINER",
  ]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.AUTH_DEV_BYPASS = "true";
  process.env.AZURE_STORAGE_CONNECTION =
    "DefaultEndpointsProtocol=https;AccountName=swatchwatchacct;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net";
  Object.assign(afterCommit, { polishInvalidations: [], prefixDeletes: [], blobDeletes: [], events: [], failBlob: false });
  jwtPayload = null;
  lockRows = activeRows;
  queryMock = async () => ({ rows: [] });
  transactionMock = async (cb) => cb({ query: async () => ({ rows: [] }) });
});
afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function fakeContext() {
  return { log() {}, warn() {}, error() {}, invocationId: "test-invocation" };
}

function fakeRequest({ method = "GET", url, headers = {}, params = {}, body }) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method,
    url,
    params,
    headers: { get: (name) => h.get(name.toLowerCase()) ?? null },
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
}

/** Dev-bypass auth lookup row for `userId` (the first query withAuth/withAdmin issues). */
function authRow(userId, { role = "user", suspended = false } = {}) {
  return { user_id: userId, external_id: `ext-${userId}`, email: `u${userId}@test.dev`, role, suspended };
}

function isAuthLookup(sql) {
  return /SELECT user_id, external_id, email/.test(sql);
}

// ═══════════════════════════════════════════════════════════════════════════
// List query parsing + SQL
// ═══════════════════════════════════════════════════════════════════════════

describe("admin-users — parseListQuery", () => {
  it("applies defaults", () => {
    const parsed = lib.parseListQuery(new URLSearchParams(""));
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.value, {
      q: undefined,
      role: undefined,
      state: undefined,
      sort: "created",
      dir: "desc",
      limit: 100,
      offset: 0,
    });
  });

  it("clamps limit and offset", () => {
    const parsed = lib.parseListQuery(new URLSearchParams("limit=9999&offset=-4"));
    assert.equal(parsed.value.limit, 500);
    assert.equal(parsed.value.offset, 0);
    assert.equal(lib.parseListQuery(new URLSearchParams("limit=0")).value.limit, 1);
    assert.equal(lib.parseListQuery(new URLSearchParams("limit=abc")).value.limit, 100);
  });

  for (const [qs, pattern] of [
    ["role=owner", /role/],
    ["state=banned", /state/],
    ["sort=password", /sort/],
    ["dir=sideways", /dir/],
    [`q=${"x".repeat(201)}`, /q must be/],
  ]) {
    it(`rejects ${qs.slice(0, 20)}`, () => {
      const parsed = lib.parseListQuery(new URLSearchParams(qs));
      assert.equal(parsed.ok, false);
      assert.match(parsed.error, pattern);
    });
  }
});

describe("admin-users — buildListFilter / buildListOrder", () => {
  it("binds the search text as an escaped ILIKE parameter, never into the SQL", () => {
    const evil = "50%_off'; DROP TABLE app_user; --";
    const { whereSql, params } = lib.buildListFilter({ q: evil });
    assert.ok(!whereSql.includes("DROP TABLE"), "search text must not reach the SQL");
    assert.deepEqual(params, ["%50\\%\\_off'; DROP TABLE app\\_user; --%"]);
    assert.match(whereSql, /u\.email ILIKE \$1/);
    assert.match(whereSql, /user_external_identities/);
  });

  it("matches a numeric query against the user id too", () => {
    const { whereSql, params } = lib.buildListFilter({ q: "42" });
    assert.deepEqual(params, ["%42%", 42]);
    assert.match(whereSql, /u\.user_id = \$2/);
  });

  it("filters role and state", () => {
    const suspended = lib.buildListFilter({ role: "admin", state: "suspended" });
    assert.deepEqual(suspended.params, ["admin"]);
    assert.match(suspended.whereSql, /COALESCE\(u\.role, 'user'\) = \$1/);
    assert.match(suspended.whereSql, /u\.suspended_at IS NOT NULL/);
    assert.match(lib.buildListFilter({ state: "active" }).whereSql, /u\.suspended_at IS NULL/);
    assert.equal(lib.buildListFilter({}).whereSql, "");
  });

  it("orders by a fixed column per sort key with a user-id tie-break", () => {
    assert.equal(lib.buildListOrder({ sort: "lastSeen", dir: "asc" }), 'ORDER BY "lastSeenAtTs" ASC NULLS LAST, "userId" ASC');
    assert.match(lib.buildListOrder({ sort: "email", dir: "desc" }), /^ORDER BY lower\(COALESCE\("email", "handle", ''\)\) DESC/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// PATCH validation + planning
// ═══════════════════════════════════════════════════════════════════════════

describe("admin-users — parseUserUpdate", () => {
  it("refuses role edits: role is assigned in Entra", () => {
    const parsed = lib.parseUserUpdate({ role: "admin" }, ADMIN, OTHER);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.code, "role_managed_in_entra");
  });

  it("refuses unknown fields and empty updates", () => {
    assert.match(lib.parseUserUpdate({ email: "x@y.z" }, ADMIN, OTHER).error, /Unknown field/);
    assert.match(lib.parseUserUpdate({}, ADMIN, OTHER).error, /Nothing to update/);
    assert.match(lib.parseUserUpdate({ note: "just a note" }, ADMIN, OTHER).error, /Nothing to update/);
    assert.match(lib.parseUserUpdate([], ADMIN, OTHER).error, /JSON object/);
  });

  it("validates handle", () => {
    assert.match(lib.parseUserUpdate({ handle: "   " }, ADMIN, OTHER).error, /handle must be/);
    assert.match(lib.parseUserUpdate({ handle: "x".repeat(65) }, ADMIN, OTHER).error, /handle must be/);
    assert.match(lib.parseUserUpdate({ handle: "bad\u0000name" }, ADMIN, OTHER).error, /control/);
    assert.match(lib.parseUserUpdate({ handle: 7 }, ADMIN, OTHER).error, /string/);
    assert.deepEqual(lib.parseUserUpdate({ handle: "  Polish Fan " }, ADMIN, OTHER).value, { handle: "Polish Fan" });
  });

  it("validates suspension fields", () => {
    assert.match(lib.parseUserUpdate({ suspended: "yes" }, ADMIN, OTHER).error, /boolean/);
    assert.match(lib.parseUserUpdate({ suspended: false, suspendedReason: "x" }, ADMIN, OTHER).error, /reactivating/);
    assert.match(lib.parseUserUpdate({ suspended: true, suspendedReason: "x".repeat(501) }, ADMIN, OTHER).error, /500/);
    assert.deepEqual(lib.parseUserUpdate({ suspended: true, suspendedReason: " spam ", note: " ticket 9 " }, ADMIN, OTHER).value, {
      suspended: true,
      suspendedReason: "spam",
      note: "ticket 9",
    });
  });

  it("refuses self-suspension with 409 cannot_modify_self", () => {
    const parsed = lib.parseUserUpdate({ suspended: true }, ADMIN, ADMIN);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, 409);
    assert.equal(parsed.code, "cannot_modify_self");
    // Editing one's own handle is fine.
    assert.equal(lib.parseUserUpdate({ handle: "me" }, ADMIN, ADMIN).ok, true);
  });
});

describe("admin-users — planUserUpdate", () => {
  const active = { handle: "old", suspendedAt: null, suspendedReason: null };
  const suspended = { handle: "old", suspendedAt: "2026-10-01 00:00:00+00", suspendedReason: "spam" };

  it("suspends with reason and actor ($2)", () => {
    const plan = lib.planUserUpdate(active, { suspended: true, suspendedReason: "abuse" }, ADMIN).value;
    assert.equal(plan.action, "user.suspend");
    assert.deepEqual(plan.setSql, ["suspended_at = now()", "suspended_reason = $2", "suspended_by_user_id = $3"]);
    assert.deepEqual(plan.params, ["abuse", ADMIN]);
    assert.deepEqual(plan.changes.suspended, { from: false, to: true });
  });

  it("reactivates and clears the suspension columns", () => {
    const plan = lib.planUserUpdate(suspended, { suspended: false }, ADMIN).value;
    assert.equal(plan.action, "user.unsuspend");
    assert.deepEqual(plan.setSql, ["suspended_at = NULL", "suspended_reason = NULL", "suspended_by_user_id = NULL"]);
    assert.deepEqual(plan.changes.suspendedReason, { from: "spam", to: null });
  });

  it("records a handle change with before/after", () => {
    const plan = lib.planUserUpdate(active, { handle: "new" }, ADMIN).value;
    assert.equal(plan.action, "user.update");
    // Only referenced values are bound: Postgres cannot type an unused parameter.
    assert.deepEqual(plan.setSql, ["handle = $2"]);
    assert.deepEqual(plan.params, ["new"]);
    assert.deepEqual(plan.changes, { handle: { from: "old", to: "new" } });
  });

  it("returns null for a no-op", () => {
    assert.equal(lib.planUserUpdate(active, { handle: "old", suspended: false }, ADMIN).value, null);
    assert.equal(lib.planUserUpdate(suspended, { suspended: true }, ADMIN).value, null);
  });

  it("refuses a reason on an active account", () => {
    const planned = lib.planUserUpdate(active, { suspendedReason: "x" }, ADMIN);
    assert.equal(planned.ok, false);
    assert.match(planned.error, /suspended account/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Suspension in the auth wrappers
// ═══════════════════════════════════════════════════════════════════════════

describe("auth — suspended accounts are rejected", () => {
  function devAuthAs(row) {
    queryMock = async (sql) => {
      if (isAuthLookup(sql)) return { rows: [row] };
      return { rows: [] };
    };
  }

  it("dev bypass lookup reads suspension without depending on the column existing", async () => {
    const seen = [];
    queryMock = async (sql) => {
      seen.push(sql);
      return { rows: [authRow(OTHER)] };
    };
    await auth.authenticateRequest(fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${OTHER}` } }), fakeContext());
    assert.match(seen[0], /to_jsonb\(app_user\.\*\) ->> 'suspended_at'/);
  });

  it("withAuth answers 403 account_suspended and never runs the handler", async () => {
    devAuthAs(authRow(OTHER, { suspended: true }));
    let ran = false;
    const wrapped = auth.withAuth(async () => {
      ran = true;
      return { status: 200 };
    });
    const res = await wrapped(fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${OTHER}` } }), fakeContext());
    assert.equal(res.status, 403);
    assert.equal(res.jsonBody.code, "account_suspended");
    assert.equal(ran, false);
  });

  it("withAdmin answers 403 account_suspended for a suspended admin", async () => {
    devAuthAs(authRow(ADMIN, { role: "admin", suspended: true }));
    let ran = false;
    const wrapped = auth.withAdmin(async () => {
      ran = true;
      return { status: 200 };
    });
    const res = await wrapped(fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${ADMIN}` } }), fakeContext());
    assert.equal(res.status, 403);
    assert.equal(res.jsonBody.code, "account_suspended");
    assert.equal(ran, false);
  });

  it("an active account passes through", async () => {
    devAuthAs(authRow(OTHER));
    const wrapped = auth.withAuth(async (_req, _ctx, userId) => ({ status: 200, jsonBody: { userId } }));
    const res = await wrapped(fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${OTHER}` } }), fakeContext());
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.userId, OTHER);
  });

  it("authenticateRequestReadOnly rejects a suspended account", async () => {
    devAuthAs(authRow(OTHER, { suspended: true }));
    await assert.rejects(
      auth.authenticateRequestReadOnly(fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${OTHER}` } }), fakeContext()),
      (error) => error instanceof auth.AccountSuspendedError
    );
  });

  it("JWT sign-in: the login upsert's RETURNING carries suspension and the request is refused", async () => {
    delete process.env.AUTH_DEV_BYPASS;
    process.env.AZURE_AD_B2C_TENANT = "tenant";
    process.env.AZURE_AD_B2C_CLIENT_ID = "client";
    jwtPayload = { oid: "oid-suspended", email: "s@test.dev", email_verified: true };
    const originalFetch = global.fetch;
    global.fetch = async () => ({ ok: true, json: async () => ({ issuer: "https://issuer", jwks_uri: "https://issuer/keys" }) });
    const txSql = [];
    transactionMock = async (cb) =>
      cb({
        query: async (sql) => {
          txSql.push(sql);
          if (/FROM user_external_identities uei/.test(sql)) return { rows: [{ userId: OTHER }] };
          if (/UPDATE app_user/.test(sql)) return { rows: [{ role: "user", suspended: true }] };
          return { rows: [] };
        },
      });
    try {
      const wrapped = auth.withAuth(async () => ({ status: 200 }));
      const res = await wrapped(fakeRequest({ url: "http://x", headers: { authorization: "Bearer jwt" } }), fakeContext());
      assert.equal(res.status, 403);
      assert.equal(res.jsonBody.code, "account_suspended");
      assert.ok(txSql.some((sql) => /RETURNING role, \(to_jsonb\(app_user\.\*\) ->> 'suspended_at'\) IS NOT NULL/.test(sql)));
    } finally {
      global.fetch = originalFetch;
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Handlers
// ═══════════════════════════════════════════════════════════════════════════

describe("functions/admin-users — routes", () => {
  it("registers list, item (GET + PATCH + DELETE on one route) and merge", () => {
    assert.deepEqual(registeredRoutes["admin-users-list"].methods, ["GET", "OPTIONS"]);
    // The Functions host rejects two functions on one route template, so the three share one.
    assert.equal(registeredRoutes["admin-users-item"].route, "users-admin/{id}");
    assert.deepEqual(registeredRoutes["admin-users-item"].methods, ["GET", "PATCH", "DELETE", "OPTIONS"]);
    assert.equal(registeredRoutes["admin-users-merge"].route, "users-admin/merge");
    const routes = Object.values(registeredRoutes).map((r) => r.route);
    assert.equal(new Set(routes).size, routes.length, "no two functions share a route");
  });
});

function adminQueryMock(handler) {
  return async (sql, params) => {
    if (isAuthLookup(sql)) {
      const id = params[0];
      return { rows: [authRow(id, { role: id === ADMIN ? "admin" : "user" })] };
    }
    return handler(sql, params);
  };
}

function detailRows(sql, params) {
  if (/FROM app_user u/.test(sql) && /WHERE u\.user_id = \$1/.test(sql)) {
    return {
      rows: [
        {
          userId: String(params[0]),
          role: "user",
          email: "target@test.dev",
          externalId: "oid-target",
          handle: "target",
          createdAt: "2026-01-01 00:00:00+00",
          suspendedAt: null,
          suspendedReason: null,
          suspendedByUserId: null,
          lastSeenAt: "2026-10-01 00:00:00+00",
          inventoryCount: "3",
          submissionCount: "0",
          captureSessionCount: "1",
          linkedExternalIds: ["oid-target"],
        },
      ],
    };
  }
  return { rows: [] };
}

describe("functions/admin-users — GET list", () => {
  it("returns 403 for a regular user without querying users", async () => {
    const seen = [];
    queryMock = adminQueryMock(async (sql) => {
      seen.push(sql);
      return { rows: [] };
    });
    const res = await registeredRoutes["admin-users-list"].handler(
      fakeRequest({ url: "http://localhost/api/users-admin", headers: { authorization: `Bearer dev:${OTHER}` } }),
      fakeContext()
    );
    assert.equal(res.status, 403);
    assert.deepEqual(seen, []);
  });

  it("400 on a bad filter", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const res = await registeredRoutes["admin-users-list"].handler(
      fakeRequest({ url: "http://localhost/api/users-admin?state=gone", headers: { authorization: `Bearer dev:${ADMIN}` } }),
      fakeContext()
    );
    assert.equal(res.status, 400);
  });

  it("binds filters and pagination and maps rows", async () => {
    const calls = [];
    queryMock = adminQueryMock(async (sql, params) => {
      calls.push({ sql, params });
      if (/COUNT\(\*\)::text AS total/.test(sql)) return { rows: [{ total: "7" }] };
      return detailRows("FROM app_user u WHERE u.user_id = $1", [OTHER]);
    });
    const res = await registeredRoutes["admin-users-list"].handler(
      fakeRequest({
        url: "http://localhost/api/users-admin?q=target&role=user&state=active&sort=inventory&dir=asc&limit=2&offset=4",
        headers: { authorization: `Bearer dev:${ADMIN}` },
      }),
      fakeContext()
    );
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.total, 7);
    assert.equal(res.jsonBody.limit, 2);
    assert.equal(res.jsonBody.offset, 4);
    assert.equal(res.jsonBody.users[0].userId, OTHER);
    assert.equal(res.jsonBody.users[0].state, "active");
    assert.equal(res.jsonBody.users[0].inventoryCount, 3);
    const page = calls.find((c) => /LIMIT \$3 OFFSET \$4/.test(c.sql));
    assert.ok(page, "page query binds limit/offset after the filter params");
    assert.deepEqual(page.params, ["%target%", "user", 2, 4]);
    assert.match(page.sql, /ORDER BY "inventoryCountNum" ASC/);
  });
});

describe("functions/admin-users — GET detail", () => {
  it("400 on a non-numeric id, 404 when missing", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const handler = registeredRoutes["admin-users-item"].handler;
    const headers = { authorization: `Bearer dev:${ADMIN}` };
    assert.equal((await handler(fakeRequest({ url: "http://x", headers, params: { id: "12abc" } }), fakeContext())).status, 400);
    assert.equal((await handler(fakeRequest({ url: "http://x", headers, params: { id: "55" } }), fakeContext())).status, 404);
  });

  it("returns the user, identities and audit events", async () => {
    queryMock = adminQueryMock(async (sql, params) => {
      if (/FROM user_external_identities\s+WHERE user_id = \$1/.test(sql)) {
        return { rows: [{ externalId: "oid-target", email: "target@test.dev", createdAt: "c", lastSeenAt: "l" }] };
      }
      if (/FROM admin_audit_event e/.test(sql)) {
        assert.deepEqual(params, [OTHER, 20]);
        return {
          rows: [
            {
              auditEventId: "5",
              actorUserId: String(ADMIN),
              actorLabel: "admin@test.dev",
              targetUserId: String(OTHER),
              action: "user.update",
              changes: { handle: { from: "a", to: "b" } },
              note: null,
              createdAt: "t",
            },
          ],
        };
      }
      return detailRows(sql, params);
    });
    const res = await registeredRoutes["admin-users-item"].handler(
      fakeRequest({ url: "http://x", headers: { authorization: `Bearer dev:${ADMIN}` }, params: { id: String(OTHER) } }),
      fakeContext()
    );
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.user.userId, OTHER);
    assert.equal(res.jsonBody.identities.length, 1);
    assert.equal(res.jsonBody.auditEvents[0].auditEventId, 5);
    assert.equal(res.jsonBody.auditEvents[0].actorUserId, ADMIN);
  });
});

describe("functions/admin-users — PATCH", () => {
  function patch(body, { as = ADMIN, id = OTHER } = {}) {
    return registeredRoutes["admin-users-item"].handler(
      fakeRequest({
        method: "PATCH",
        url: `http://localhost/api/users-admin/${id}`,
        headers: { authorization: `Bearer dev:${as}` },
        params: { id: String(id) },
        body,
      }),
      fakeContext()
    );
  }

  function txRecorder(current, { failUpdateWith } = {}) {
    const statements = [];
    let transactions = 0;
    transactionMock = async (cb) => {
      transactions++;
      return cb({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (/FOR UPDATE/.test(sql)) return { rows: current ? [current] : [] };
          if (/^\s*UPDATE app_user/.test(sql) && failUpdateWith) {
            throw Object.assign(new Error("dup"), { code: failUpdateWith });
          }
          return { rows: [], rowCount: 1 };
        },
      });
    };
    return { statements, count: () => transactions };
  }

  it("a regular user gets 403 and nothing runs", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const tx = txRecorder({ handle: "x", suspendedAt: null, suspendedReason: null });
    const res = await patch({ suspended: true }, { as: OTHER, id: 77 });
    assert.equal(res.status, 403);
    assert.equal(tx.count(), 0);
  });

  it("an admin cannot suspend themselves (409) and no transaction runs", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const tx = txRecorder({ handle: "x", suspendedAt: null, suspendedReason: null });
    const res = await patch({ suspended: true }, { id: ADMIN });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "cannot_modify_self");
    assert.equal(tx.count(), 0);
  });

  it("role edits are refused with 400", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const res = await patch({ role: "admin" });
    assert.equal(res.status, 400);
    assert.equal(res.jsonBody.code, "role_managed_in_entra");
  });

  it("suspends: locks the row, updates it and writes the audit event in the same transaction", async () => {
    queryMock = adminQueryMock(async (sql, params) => detailRows(sql, params));
    const tx = txRecorder({ handle: "target", suspendedAt: null, suspendedReason: null });
    const res = await patch({ suspended: true, suspendedReason: "spam", note: "ticket 12" });
    assert.equal(res.status, 200);
    assert.equal(tx.count(), 1);
    const [lock, update, audit] = tx.statements;
    assert.match(lock.sql, /FOR UPDATE/);
    assert.deepEqual(lock.params, [OTHER]);
    assert.match(update.sql, /SET suspended_at = now\(\), suspended_reason = \$2, suspended_by_user_id = \$3/);
    assert.deepEqual(update.params, [OTHER, "spam", ADMIN]);
    assert.match(audit.sql, /INSERT INTO admin_audit_event/);
    assert.equal(audit.params[0], ADMIN);
    assert.equal(audit.params[1], OTHER);
    assert.equal(audit.params[2], "user.suspend");
    assert.deepEqual(JSON.parse(audit.params[3]).suspended, { from: false, to: true });
    assert.equal(audit.params[4], "ticket 12");
  });

  it("a no-op writes neither the row nor an audit event", async () => {
    queryMock = adminQueryMock(async (sql, params) => detailRows(sql, params));
    const tx = txRecorder({ handle: "target", suspendedAt: null, suspendedReason: null });
    const res = await patch({ handle: "target" });
    assert.equal(res.status, 200);
    assert.equal(tx.statements.length, 1, "only the lock query runs");
  });

  it("404 for a missing user, 409 for a taken handle", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    txRecorder(null);
    assert.equal((await patch({ handle: "x" })).status, 404);

    const tx = txRecorder({ handle: "target", suspendedAt: null, suspendedReason: null }, { failUpdateWith: "23505" });
    const res = await patch({ handle: "taken" });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "handle_taken");
    assert.ok(!tx.statements.some((s) => /admin_audit_event/.test(s.sql)), "no audit row for a failed change");
  });

  it("400 for invalid JSON", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const res = await registeredRoutes["admin-users-item"].handler(
      fakeRequest({ method: "PATCH", url: "http://x", headers: { authorization: `Bearer dev:${ADMIN}` }, params: { id: "3" } }),
      fakeContext()
    );
    assert.equal(res.status, 400);
  });
});

describe("functions/admin-users — merge guards", () => {
  function mergeTx(sourceSuspended) {
    const statements = [];
    transactionMock = async (cb) =>
      cb({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (/WHERE user_id = ANY/.test(sql)) {
            return {
              rows: [
                {
                  userId: "10",
                  role: "user",
                  email: "source@test.dev",
                  externalId: "oid-source",
                  suspendedAt: sourceSuspended ? "2026-10-01T00:00:00.000Z" : null,
                  suspendedReason: sourceSuspended ? "spam" : null,
                  suspendedByUserId: sourceSuspended ? "2" : null,
                },
                { userId: "20", role: "user", email: "t@test.dev", externalId: "oid-t", suspendedAt: null, suspendedReason: null, suspendedByUserId: null },
              ],
            };
          }
          return { rows: [], rowCount: 1 };
        },
      });
    return statements;
  }

  function merge(body) {
    return registeredRoutes["admin-users-merge"].handler(
      fakeRequest({ method: "POST", url: "http://x", headers: { authorization: `Bearer dev:${ADMIN}` }, body }),
      fakeContext()
    );
  }

  it("refuses merging away the caller's own account (409) before any transaction", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    const res = await merge({ sourceUserId: ADMIN, targetUserId: 20 });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "cannot_modify_self");
    assert.equal(statements.length, 0);
  });

  it("answers 400 to a JSON body that is not an object (#857)", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    for (const body of [null, [], "x", 5]) {
      const res = await registeredRoutes["admin-users-merge"].handler(
        { ...fakeRequest({ method: "POST", url: "http://x", headers: { authorization: `Bearer dev:${ADMIN}` } }), json: async () => body },
        fakeContext()
      );
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    assert.equal(statements.length, 0);
  });

  it("carries a source suspension onto the target and audits it", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(true);
    const res = await merge({ sourceUserId: 10, targetUserId: 20 });
    assert.equal(res.status, 200);
    const carry = statements.find((s) => /SET suspended_at = \$2, suspended_reason = \$3, suspended_by_user_id = \$4/.test(s.sql));
    assert.ok(carry, "target inherits the suspension");
    assert.deepEqual(carry.params, [20, "2026-10-01T00:00:00.000Z", "spam", "2"]);
    const audit = statements.find((s) => /INSERT INTO admin_audit_event/.test(s.sql));
    assert.deepEqual(JSON.parse(audit.params[3]).suspended, { from: false, to: true });
  });

  it("refuses to suspend the acting admin by merging a suspended account into theirs", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = [];
    transactionMock = async (cb) =>
      cb({
        query: async (sql) => {
          statements.push(sql);
          return {
            rows: [
              { userId: "10", role: "user", suspendedAt: "2026-10-01T00:00:00.000Z" },
              { userId: String(ADMIN), role: "admin", suspendedAt: null },
            ],
          };
        },
      });
    const res = await merge({ sourceUserId: 10, targetUserId: ADMIN });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "cannot_modify_self");
    assert.ok(!statements.some((sql) => /^\s*(UPDATE|DELETE|INSERT)/.test(sql)), "nothing was changed");
  });

  it("changes nothing for an admin who was suspended or removed meanwhile", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    for (const rows of [[{ lockedUserId: String(ADMIN), isSuspended: true }], []]) {
      lockRows = () => rows;
      const statements = mergeTx(false);
      assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 403);
      assert.equal(statements.length, 0);
    }
  });

  it("moves looks, barcodes, imports and private shades before deleting the source", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 200);
    const at = (pattern) => statements.findIndex((s) => pattern.test(s.sql));
    const deleted = at(/DELETE FROM app_user/);
    for (const pattern of [
      /UPDATE user_look /,
      /UPDATE user_shade_barcode /,
      /UPDATE polish_import_session /,
      /UPDATE shade SET created_by_user_id/,
      /UPDATE feature_flag/,
    ]) {
      assert.ok(at(pattern) >= 0 && at(pattern) < deleted, String(pattern));
    }
    assert.ok(at(/UPDATE inventory_nail_photo/) < at(/DELETE FROM user_inventory_item/));
    assert.deepEqual(statements[at(/UPDATE feature_flag/)].params, [20, 10]);
  });

  it("drops the target's unsent email of a kind the source was sent, then moves sent email and preference (#1081)", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 200);
    const at = (sql) => statements.findIndex((s) => s.sql === sql);
    const steps = [
      [lib.DELETE_UNSENT_TARGET_EMAIL_SQL, [20, 10]],
      [lib.MOVE_SENT_EMAIL_SQL, [20, 10]],
      [lib.MOVE_EMAIL_PREFERENCE_SQL, [20, 10]],
    ];
    let previous = -1;
    for (const [sql, params] of steps) {
      assert.ok(typeof sql === "string" && at(sql) > previous, `${sql} runs, in order`);
      assert.deepEqual(statements[at(sql)].params, params);
      previous = at(sql);
    }
    assert.ok(previous < statements.findIndex((s) => /DELETE FROM app_user/.test(s.sql)), "before the source is deleted");
    assert.ok(!statements.some((s) => /UPDATE email_message\s+SET status/.test(s.sql)), "unmoved email goes with the source");
  });

  it("recomputes wear stats from the mani log for every polish the source held or wore (#765)", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    const run = transactionMock;
    transactionMock = (cb) =>
      run((client) =>
        cb({
          query: async (sql, params) => {
            const result = await client.query(sql, params);
            return /UNION\s+SELECT mp\.shade_id/.test(sql) ? { rows: [{ shadeId: "5" }, { shadeId: "9" }] } : result;
          },
        })
      );
    assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 200);
    const at = (pattern) => statements.findIndex((s) => pattern.test(s.sql));
    const collected = at(/FROM user_inventory_item WHERE user_id = \$1[\s\S]+UNION[\s\S]+WHERE m\.user_id = \$1/);
    const recomputed = at(/SET wear_count\s+= COALESCE\(w\.wear_count, 0\)/);
    assert.deepEqual(statements[collected].params, [10]);
    assert.deepEqual(statements[recomputed].params, [20, [5, 9], true]);
    assert.ok(collected < at(/UPDATE user_inventory_item target/), "read before the rows move");
    assert.ok(recomputed > at(/UPDATE manicure\s/) && recomputed < at(/DELETE FROM app_user/), "after the mani log moved");
    assert.doesNotMatch(statements[at(/UPDATE user_inventory_item target/)].sql, /wear_count|last_worn_at/);
    // An undo of an earlier automatic add must see that the row changed (#533).
    assert.match(statements[at(/UPDATE user_inventory_item target/)].sql, /updated_at = now\(\)/);
  });

  it("drops the request ids of the manis it moves, so none can clash with the target's (#990)", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 200);
    const [moved, ...others] = statements.filter((s) => /UPDATE manicure\s/.test(s.sql));
    assert.deepEqual(others, []);
    assert.match(moved.sql, /SET user_id = \$1,\s+client_request_id = NULL\s+WHERE user_id = \$2/);
    assert.deepEqual(moved.params, [20, 10]);
  });

  it("leaves the target's state alone when the source is active", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = mergeTx(false);
    assert.equal((await merge({ sourceUserId: 10, targetUserId: 20 })).status, 200);
    assert.ok(!statements.some((s) => /SET suspended_at = \$2/.test(s.sql)));
  });
});

describe("functions/admin-users — merge is audited", () => {
  it("writes a user.merge audit row inside the merge transaction", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = [];
    transactionMock = async (cb) =>
      cb({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (/WHERE user_id = ANY/.test(sql)) {
            return {
              rows: [
                // BIGINT ids arrive as strings from node-postgres.
                { userId: "10", role: "user", email: "source@test.dev", externalId: "oid-source" },
                { userId: "20", role: "admin", email: "target@test.dev", externalId: "oid-target" },
              ],
            };
          }
          return { rows: [], rowCount: 1 };
        },
      });
    const res = await registeredRoutes["admin-users-merge"].handler(
      fakeRequest({
        method: "POST",
        url: "http://x",
        headers: { authorization: `Bearer dev:${ADMIN}` },
        body: { sourceUserId: 10, targetUserId: 20 },
      }),
      fakeContext()
    );
    assert.equal(res.status, 200);
    const audit = statements.find((s) => /INSERT INTO admin_audit_event/.test(s.sql));
    assert.ok(audit, "merge writes an audit row");
    assert.deepEqual(audit.params.slice(0, 3), [ADMIN, 20, "user.merge"]);
    assert.equal(JSON.parse(audit.params[3]).sourceUserId, 10);
    assert.equal(res.jsonBody.targetRole, "admin");
    const deleteIndex = statements.findIndex((s) => /DELETE FROM app_user/.test(s.sql));
    assert.ok(statements.indexOf(audit) > deleteIndex, "audit row is written after the merge statements");
  });

  it("moves the source's bottle eval samples to the target before deleting the source", async () => {
    queryMock = adminQueryMock(async () => ({ rows: [] }));
    const statements = [];
    transactionMock = async (cb) =>
      cb({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (/WHERE user_id = ANY/.test(sql)) {
            return {
              rows: [
                { userId: "10", role: "admin", email: "source@test.dev", externalId: "oid-source" },
                { userId: "20", role: "admin", email: "target@test.dev", externalId: "oid-target" },
              ],
            };
          }
          if (/UPDATE bottle_eval_sample/.test(sql)) return { rows: [], rowCount: 4 };
          return { rows: [], rowCount: 1 };
        },
      });
    const res = await registeredRoutes["admin-users-merge"].handler(
      fakeRequest({
        method: "POST",
        url: "http://x",
        headers: { authorization: `Bearer dev:${ADMIN}` },
        body: { sourceUserId: 10, targetUserId: 20 },
      }),
      fakeContext()
    );
    assert.equal(res.status, 200);
    const moveIndex = statements.findIndex((s) => /UPDATE bottle_eval_sample\s+SET created_by_user_id = \$1\s+WHERE created_by_user_id = \$2/.test(s.sql));
    assert.ok(moveIndex >= 0, "eval samples are re-owned inside the merge transaction");
    assert.deepEqual(statements[moveIndex].params, [20, 10]);
    const deleteIndex = statements.findIndex((s) => /DELETE FROM app_user/.test(s.sql));
    assert.ok(moveIndex < deleteIndex, "samples move before the source user is deleted");
    const audit = statements.find((s) => /INSERT INTO admin_audit_event/.test(s.sql));
    assert.equal(JSON.parse(audit.params[3]).bottleEvalSamplesMoved, 4);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// DELETE /api/users-admin/{id} (#1214)
// ═══════════════════════════════════════════════════════════════════════════

describe("admin-users — parseUserDelete", () => {
  it("asks for the exact confirmation word before anything else", () => {
    for (const body of [null, undefined, "DELETE", [], {}, { confirm: "delete" }, { confirm: true }, { confirm: "DELETE " }]) {
      const parsed = lib.parseUserDelete(body, ADMIN, OTHER);
      assert.equal(parsed.ok, false);
      assert.equal(parsed.code, "confirmation_required", JSON.stringify(body));
    }
    // Also for the admin's own id: the word comes first.
    assert.equal(lib.parseUserDelete({}, ADMIN, ADMIN).code, "confirmation_required");
  });

  it("refuses an admin's own account with 409 cannot_modify_self", () => {
    const parsed = lib.parseUserDelete({ confirm: "DELETE" }, ADMIN, ADMIN);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.status, 409);
    assert.equal(parsed.code, "cannot_modify_self");
  });

  it("refuses unknown fields, a flag that is not a boolean and an over-long note", () => {
    assert.equal(lib.parseUserDelete({ confirm: "DELETE", userId: 3 }, ADMIN, OTHER).ok, false);
    assert.equal(lib.parseUserDelete({ confirm: "DELETE", staleAdminRole: "yes" }, ADMIN, OTHER).ok, false);
    assert.equal(lib.parseUserDelete({ confirm: "DELETE", note: "x".repeat(501) }, ADMIN, OTHER).ok, false);
  });

  it("reads the flag as false unless it is true, and trims the note", () => {
    assert.deepEqual(lib.parseUserDelete({ confirm: "DELETE" }, ADMIN, OTHER).value, { staleAdminRole: false });
    assert.deepEqual(lib.parseUserDelete({ confirm: "DELETE", staleAdminRole: false, note: "  " }, ADMIN, OTHER).value, {
      staleAdminRole: false,
    });
    assert.deepEqual(lib.parseUserDelete({ confirm: "DELETE", staleAdminRole: true, note: " gone in Entra " }, ADMIN, OTHER).value, {
      staleAdminRole: true,
      note: "gone in Entra",
    });
  });
});

describe("functions/admin-users — DELETE", () => {
  const deletion = require("../dist/lib/account-deletion");
  const CONFIRM = { confirm: "DELETE" };
  const MEDIA_ACCOUNT = "https://swatchwatchacct.blob.core.windows.net/nail-photos";

  function remove(body, { as = ADMIN, id = OTHER } = {}) {
    return registeredRoutes["admin-users-item"].handler(
      fakeRequest({
        method: "DELETE",
        url: `http://localhost/api/users-admin/${id}`,
        headers: { authorization: `Bearer dev:${as}` },
        params: { id: String(id) },
        body,
      }),
      fakeContext()
    );
  }

  /**
   * The deletion's transaction: answers the statements of lib/account-deletion for one account and
   * records every statement, in order. `account: null` is an id with no account.
   */
  function deleteTx({ account = { role: "user", suspended: false }, ownsEvalSamples = false, media = [], failOn } = {}) {
    const statements = [];
    const state = { transactions: 0, committed: false, lockedIds: null };
    lockRows = (ids) => {
      state.lockedIds = ids;
      return activeRows(ids);
    };
    transactionMock = async (cb) => {
      state.transactions++;
      const result = await cb({
        query: async (sql, params) => {
          statements.push({ sql, params });
          if (failOn?.test(sql)) throw new Error("simulated database failure");
          if (sql === deletion.LOCK_ACCOUNT_SQL) return { rows: account ? [account] : [] };
          if (sql === deletion.OWNS_BOTTLE_EVAL_SQL) return { rows: [{ ownsEvalSamples }] };
          if (sql === deletion.SELECT_USER_MEDIA_SQL) return { rows: media };
          if (sql === deletion.SELECT_PRIVATE_SHADES_SQL) return { rows: [] };
          if (/^DELETE FROM user_inventory_item/.test(sql)) return { rows: [], rowCount: 3 };
          if (/^DELETE FROM manicure/.test(sql)) return { rows: [], rowCount: 2 };
          return { rows: [], rowCount: 0 };
        },
      });
      state.committed = true;
      return result;
    };
    const indexOf = (match) =>
      statements.findIndex((entry) => (typeof match === "string" ? entry.sql === match : match.test(entry.sql)));
    return { statements, state, indexOf, ran: (match) => indexOf(match) !== -1 };
  }

  /** Outside the transaction: auth, the "is the row still there" read and the media row cleanup. */
  function outsideQueries({ accountStillThere = true } = {}) {
    const statements = [];
    queryMock = adminQueryMock(async (sql, params) => {
      statements.push({ sql, params });
      if (sql === deletion.LOCK_ACCOUNT_SQL) return { rows: accountStillThere ? [{ role: "user", suspended: false }] : [] };
      return { rows: [] };
    });
    return statements;
  }

  function assertNothingDeleted(tx) {
    assert.ok(!tx.ran(/^\s*DELETE/), "no row was deleted");
    assert.ok(!tx.ran(/admin_audit_event/), "no audit row was written");
    assert.deepEqual(afterCommit.blobDeletes, []);
    assert.deepEqual(afterCommit.polishInvalidations, []);
    assert.ok(!afterCommit.events.some((event) => event.name === "admin.user_deleted"));
  }

  it("a regular user gets 403 and nothing runs", async () => {
    outsideQueries();
    const tx = deleteTx();
    const res = await remove(CONFIRM, { as: OTHER, id: 77 });
    assert.equal(res.status, 403);
    assert.equal(tx.state.transactions, 0);
  });

  it("deletes nothing without the exact confirmation word, and opens no transaction", async () => {
    outsideQueries();
    const tx = deleteTx();
    for (const body of [undefined, {}, { confirm: "delete" }, { confirm: "yes" }, ["DELETE"]]) {
      const res = await remove(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.jsonBody.code, "confirmation_required");
    }
    assert.equal(tx.state.transactions, 0);
  });

  it("400 on an id that is not a positive integer, and on a field it does not know", async () => {
    outsideQueries();
    const tx = deleteTx();
    assert.equal((await remove(CONFIRM, { id: "12abc" })).status, 400);
    assert.equal((await remove(CONFIRM, { id: "0" })).status, 400);
    assert.equal((await remove({ ...CONFIRM, userId: ADMIN })).status, 400);
    assert.equal(tx.state.transactions, 0);
  });

  it("an admin cannot delete their own account (409) and no transaction runs", async () => {
    outsideQueries();
    const tx = deleteTx({ account: { role: "admin", suspended: false } });
    const res = await remove(CONFIRM, { id: ADMIN });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "cannot_modify_self");
    assert.equal(tx.state.transactions, 0);
  });

  it("deletes the account with the self-serve route's own statements, and audits it in the same transaction", async () => {
    outsideQueries();
    const tx = deleteTx({ account: { role: "user", suspended: false, email: "gone@test.dev" } });
    const res = await remove({ ...CONFIRM, note: "Entra user deleted" });

    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { deleted: true, userId: OTHER, mediaPending: 0 });
    assert.equal(tx.state.transactions, 1);
    assert.deepEqual([...tx.state.lockedIds].sort((a, b) => a - b), [ADMIN, OTHER], "the acting admin's row is locked with the target's");

    // Every statement of the shared delete list ran, for the target and nobody else.
    for (const step of deletion.USER_OWNED_DELETES) {
      const ran = tx.statements.filter((entry) => entry.sql === step.sql);
      assert.equal(ran.length, 1, step.table);
      assert.deepEqual(ran[0].params, [OTHER], step.table);
    }
    const accountDelete = tx.indexOf(deletion.DELETE_ACCOUNT_SQL);
    assert.deepEqual(tx.statements[accountDelete].params, [OTHER]);

    const audit = tx.statements[tx.indexOf(/INSERT INTO admin_audit_event/)];
    assert.ok(tx.indexOf(/INSERT INTO admin_audit_event/) > accountDelete, "written once the account is deleted");
    assert.equal(audit.params[0], ADMIN);
    assert.equal(audit.params[1], OTHER);
    assert.equal(audit.params[2], "user.delete");
    assert.deepEqual(JSON.parse(audit.params[3]), {
      role: "user",
      email: "gone@test.dev",
      inventoryItems: 3,
      manicures: 2,
      captureSessions: 0,
      looks: 0,
      shareLinks: 0,
      importSessions: 0,
      privateShades: 0,
      photos: 0,
    });
    assert.equal(audit.params[4], "Entra user deleted");
  });

  it("audits an account with no stored email as email null", async () => {
    outsideQueries();
    const tx = deleteTx();
    assert.equal((await remove(CONFIRM)).status, 200);
    const audit = tx.statements[tx.indexOf(/INSERT INTO admin_audit_event/)];
    const changes = JSON.parse(audit.params[3]);
    assert.ok("email" in changes, "the key is always there");
    assert.equal(changes.email, null);
  });

  it("drops the deleted account's caches and sends one telemetry event with counts only", async () => {
    outsideQueries();
    // The email is for the audit row alone: it must not reach telemetry.
    deleteTx({ account: { role: "user", suspended: false, email: "gone@test.dev" } });
    assert.equal((await remove(CONFIRM)).status, 200);

    assert.deepEqual(afterCommit.polishInvalidations, [OTHER]);
    assert.deepEqual(afterCommit.prefixDeletes, [`polishes:detail:u:${OTHER}:`]);
    const events = afterCommit.events.filter((event) => event.name.startsWith("admin."));
    assert.deepEqual(events.map((event) => event.name), ["admin.user_deleted"]);
    assert.deepEqual(events[0].properties, {
      inventoryItems: 3,
      manicures: 2,
      captureSessions: 0,
      looks: 0,
      shareLinks: 0,
      importSessions: 0,
      privateShades: 0,
      adminRole: false,
      mediaDeleted: 0,
      mediaFailed: 0,
      mediaLeftInPlace: 0,
      blobsRemaining: 0,
    });
  });

  it("deletes the account's photos after the commit, blob first and then the row", async () => {
    const outside = outsideQueries();
    const photo = `${MEDIA_ACCOUNT}/${OTHER}/nail/a.jpg`;
    const thumb = `${MEDIA_ACCOUNT}/${OTHER}/nail/a.thumb.jpg`;
    const tx = deleteTx({ media: [{ imageId: "101", storageUrl: photo, thumbUrl: thumb, ownerId: String(OTHER) }] });
    const realDelete = afterCommit.blobDeletes.push.bind(afterCommit.blobDeletes);
    afterCommit.blobDeletes.push = (url) => {
      assert.equal(tx.state.committed, true, "no blob is deleted before the rows are committed");
      return realDelete(url);
    };

    const res = await remove(CONFIRM);
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0);
    assert.deepEqual([...afterCommit.blobDeletes], [photo, thumb]);
    const rows = outside.find((entry) => entry.sql === deletion.DELETE_MEDIA_ROWS_SQL);
    assert.deepEqual(rows.params, [["101"], [OTHER]]);
    assert.equal(JSON.parse(tx.statements[tx.indexOf(/admin_audit_event/)].params[3]).photos, 1);
  });

  it("still answers 200 when a photo's blob cannot be deleted, and keeps its row for the sweep", async () => {
    const outside = outsideQueries();
    deleteTx({
      media: [{ imageId: "101", storageUrl: `${MEDIA_ACCOUNT}/${OTHER}/nail/a.jpg`, thumbUrl: null, ownerId: String(OTHER) }],
    });
    afterCommit.failBlob = true;
    const res = await remove(CONFIRM);
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 1);
    assert.ok(!outside.some((entry) => entry.sql === deletion.DELETE_MEDIA_ROWS_SQL));
  });

  it("refuses an active admin account with 403, whatever the request says", async () => {
    outsideQueries();
    for (const body of [CONFIRM, { ...CONFIRM, staleAdminRole: true }]) {
      const tx = deleteTx({ account: { role: "admin", suspended: false } });
      const res = await remove(body);
      assert.equal(res.status, 403);
      assert.equal(res.jsonBody.code, "admin_account");
      assertNothingDeleted(tx);
    }
    assert.deepEqual(
      afterCommit.events.filter((event) => event.name.startsWith("admin.")).map((event) => [event.name, event.properties.reason]),
      [
        ["admin.user_delete_refused", "admin_account"],
        ["admin.user_delete_refused", "admin_account"],
      ]
    );
  });

  it("refuses a suspended admin account until the admin says its role is out of date", async () => {
    outsideQueries();
    const refused = deleteTx({ account: { role: "admin", suspended: true } });
    const first = await remove(CONFIRM);
    assert.equal(first.status, 403);
    assert.equal(first.jsonBody.code, "admin_account");
    assertNothingDeleted(refused);

    const tx = deleteTx({ account: { role: "admin", suspended: true } });
    const res = await remove({ ...CONFIRM, staleAdminRole: true });
    assert.equal(res.status, 200);
    assert.ok(tx.ran(deletion.DELETE_ACCOUNT_SQL));
    const changes = JSON.parse(tx.statements[tx.indexOf(/admin_audit_event/)].params[3]);
    assert.equal(changes.role, "admin");
    assert.equal(changes.staleAdminRole, true, "the audit row says the admin role was called out of date");
    assert.equal(afterCommit.events.find((event) => event.name === "admin.user_deleted").properties.adminRole, true);
  });

  it("refuses an account that still owns bottle-eval samples with 409", async () => {
    outsideQueries();
    const tx = deleteTx({ ownsEvalSamples: true });
    const res = await remove(CONFIRM);
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "owns_admin_data");
    assertNothingDeleted(tx);
  });

  it("404 for an id with no account, with no audit row", async () => {
    outsideQueries();
    const tx = deleteTx({ account: null });
    const res = await remove(CONFIRM);
    assert.equal(res.status, 404);
    assertNothingDeleted(tx);
  });

  it("the audit row holds the email and nothing else about the person: no name, handle or sign-in id", async () => {
    outsideQueries();
    const tx = deleteTx({ account: { role: "user", suspended: false, email: "gone@test.dev" } });
    await remove({ ...CONFIRM, staleAdminRole: true });
    const changes = JSON.parse(tx.statements[tx.indexOf(/admin_audit_event/)].params[3]);
    assert.equal(changes.email, "gone@test.dev");
    for (const [key, value] of Object.entries(changes)) {
      if (key === "email") continue;
      assert.ok(key === "role" || typeof value === "number", `${key} is the role or a count`);
    }
    assert.equal(changes.staleAdminRole, undefined, "not claimed for an account that was not an admin");
  });

  it("says that nothing was deleted (500 delete_failed) only when the account row is still there", async () => {
    outsideQueries({ accountStillThere: true });
    deleteTx({ failOn: /^\s*DELETE FROM app_user/ });
    const rolledBack = await remove(CONFIRM);
    assert.equal(rolledBack.status, 500);
    assert.equal(rolledBack.jsonBody.code, "delete_failed");
    assert.deepEqual(afterCommit.polishInvalidations, []);

    // The failure arrived while the commit was being acknowledged: the row is gone.
    outsideQueries({ accountStillThere: false });
    deleteTx({ failOn: /^\s*DELETE FROM app_user/ });
    const unknown = await remove(CONFIRM);
    assert.equal(unknown.status, 500);
    assert.equal(unknown.jsonBody.code, undefined);
    assert.deepEqual(afterCommit.polishInvalidations, [OTHER], "its caches are dropped all the same");
    assert.ok(afterCommit.events.some((event) => event.name === "admin.user_deleted_unconfirmed"));
  });

  it("an audit row that cannot be written fails the whole deletion", async () => {
    outsideQueries({ accountStillThere: true });
    const tx = deleteTx({ failOn: /INSERT INTO admin_audit_event/ });
    const res = await remove(CONFIRM);
    assert.equal(res.status, 500);
    assert.equal(res.jsonBody.code, "delete_failed");
    assert.equal(tx.state.committed, false, "the transaction did not commit");
    assert.deepEqual(afterCommit.blobDeletes, []);
  });

  it("changes nothing for an admin who was suspended or removed meanwhile", async () => {
    outsideQueries();
    const tx = deleteTx();
    lockRows = (ids) => ids.map((id) => ({ lockedUserId: String(id), isSuspended: id === ADMIN }));
    const suspended = await remove(CONFIRM);
    assert.equal(suspended.status, 403);
    assert.equal(suspended.jsonBody.code, "account_suspended");

    lockRows = (ids) => activeRows(ids.filter((id) => id !== ADMIN));
    assert.equal((await remove(CONFIRM)).status, 403);
    assert.equal(tx.statements.length, 0, "nothing ran after the lock");
  });

  it("answers 405 to a method the item route does not know, and never deletes as a fallback", async () => {
    outsideQueries();
    const tx = deleteTx();
    const res = await registeredRoutes["admin-users-item"].handler(
      fakeRequest({
        method: "PUT",
        url: `http://localhost/api/users-admin/${OTHER}`,
        headers: { authorization: `Bearer dev:${ADMIN}` },
        params: { id: String(OTHER) },
        body: CONFIRM,
      }),
      fakeContext()
    );
    assert.equal(res.status, 405);
    assert.equal(tx.state.transactions, 0);
  });
});
