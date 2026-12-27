/**
 * A route that answers 500 reports the exception to telemetry, with a request id for the caller. A bare
 * `context.error` is only a log line, and the host counts a returned 500 as a successful request, so no
 * alert would see it. Runs without a database or storage account.
 */
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

process.env.AUTH_DEV_BYPASS = "true";
const routes = {};
let exceptions = [];
let databaseError = null;
const down = async (sql, params) => {
  if (/FROM\s+app_user/i.test(String(sql))) return { rows: [{ user_id: Number(params?.[0] ?? 1), external_id: "a", email: null, role: "admin" }] };
  throw databaseError ?? new Error("connect ECONNREFUSED 10.0.0.4:5432");
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "@azure/functions") {
    const register = (name, options) => (routes[name] = options);
    return { app: { http: register, timer() {}, storageQueue() {}, setup() {} } };
  }
  if (/\/db$/.test(request)) return { query: down, transaction: down, getPool: () => ({}), closePool: async () => {} };
  const loaded = originalLoad.call(this, request, ...rest);
  if (/\/telemetry$/.test(request)) return { ...loaded, trackEvent() {}, trackException: (error, properties) => exceptions.push({ error, properties }) };
  return loaded;
};
require("../dist/functions/reference");
require("../dist/functions/admin-reference");
require("../dist/functions/ingestion");
after(() => {
  Module._load = originalLoad;
  delete process.env.AUTH_DEV_BYPASS;
});

async function call(name, params = {}, method = "GET") {
  const url = `http://localhost:7071/api/${name}`;
  const request = {
    method,
    url,
    params,
    query: new URL(url).searchParams,
    headers: new Headers({ authorization: "Bearer dev:1" }),
    json: async () => ({}),
    text: async () => "",
  };
  const quiet = () => {};
  return routes[name].handler(request, { invocationId: "inv-1", log: quiet, warn: quiet, error: quiet, info: quiet, debug: quiet, trace: quiet });
}

describe("a 500 is reported as an exception", () => {
  beforeEach(() => {
    exceptions = [];
    databaseError = null;
  });

  for (const [route, params] of [
    ["reference-finishes", {}],
    ["reference-harmonies", {}],
    ["admin-finishes", {}],
    ["admin-harmonies", {}],
    ["ingestion-jobs", {}],
    ["ingestion-job-detail", { id: "1" }],
  ]) {
    it(route, async () => {
      assert.ok(routes[route], `${route} is registered (${Object.keys(routes).join(", ")})`);
      const res = await call(route, params);
      assert.equal(res.status, 500);
      assert.equal(res.jsonBody.requestId, "inv-1");
      assert.doesNotMatch(JSON.stringify(res.jsonBody), /ECONNREFUSED/);
      assert.equal(exceptions.length, 1);
      assert.match(exceptions[0].properties.handler, /^[a-z-]+\.[a-z-]+$/);
    });
  }

  it("text the database cannot store (a NUL character) is the caller's 400, not an incident", async () => {
    for (const code of ["22021", "22P05"]) {
      databaseError = Object.assign(new Error('invalid byte sequence for encoding "UTF8": 0x00'), { code });
      const res = await call("ingestion-jobs");
      assert.equal(res.status, 400);
      assert.doesNotMatch(res.jsonBody.error, /UTF8|0x00/);
    }
    assert.deepEqual(exceptions, []);
  });

  it("an id too large for its smallint key is a 400", async () => {
    assert.equal((await call("admin-finish-item", { id: "999999999" }, "DELETE")).status, 400);
    assert.equal((await call("admin-harmony-item", { id: "32768" }, "DELETE")).status, 400);
  });
});

describe("withAuth and withAdmin keep signed-in answers out of caches", () => {
  const { withAuth, withAdmin } = require("../dist/lib/auth");
  const run = async (wrap, response) => {
    const quiet = () => {};
    const request = { method: "GET", url: "http://localhost/api/x", headers: new Headers({ authorization: "Bearer dev:1" }) };
    return wrap(async () => response)(request, { invocationId: "i", log: quiet, warn: quiet, error: quiet });
  };

  it("adds no-store, beside the headers the handler set", async () => {
    for (const wrap of [withAuth, withAdmin]) {
      assert.deepEqual((await run(wrap, { status: 200, jsonBody: [] })).headers, { "Cache-Control": "private, no-store" });
      const csv = await run(wrap, { status: 200, headers: { "Content-Type": "text/csv" } });
      assert.deepEqual(csv.headers, { "Content-Type": "text/csv", "Cache-Control": "private, no-store" });
    }
  });

  it("leaves a rule the handler chose, whatever its spelling", async () => {
    const chosen = { "cache-control": "private, max-age=300" };
    assert.deepEqual((await run(withAuth, { status: 200, headers: chosen })).headers, chosen);
  });
});
