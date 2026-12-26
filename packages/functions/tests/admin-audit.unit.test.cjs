const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// Admin changes to shared settings and reference data are validated and recorded (#685).

const mockModules = {};
function registerMock(id, exports) {
  mockModules[id] = exports;
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};

const routes = {};
registerMock("@azure/functions", {
  app: {
    http: (name, opts) => {
      routes[name] = opts;
    },
    storageQueue: () => {},
    timer: () => {},
  },
});

const ADMIN = 7;
registerMock("lib/auth", {
  withAdmin: (handler) => (request, context) => handler(request, context, ADMIN),
  withAuth: (handler) => (request, context) => handler(request, context, ADMIN),
});
registerMock("lib/http", { withCors: (handler) => handler });

let events = [];
registerMock("telemetry", {
  trackEvent: (name, properties) => events.push({ name, properties }),
  trackMetric: () => {},
  trackException: () => {},
});

let dbCalls = [];
let dbRespond = () => ({ rows: [], rowCount: 0 });
const fakeQuery = async (sql, params) => {
  dbCalls.push({ sql, params });
  return dbRespond(sql, params);
};
registerMock("lib/db", {
  query: fakeQuery,
  transaction: async (fn) => fn({ query: fakeQuery }),
  getPool: () => ({}),
  closePool: async () => {},
});
registerMock("./db", require.cache["lib/db"].exports);

require("../dist/functions/admin-reference");
require("../dist/functions/ingestion");

const context = { log: () => {}, warn: () => {}, error: () => {} };
function request(method, { body, id } = {}) {
  return {
    method,
    params: id === undefined ? {} : { id: String(id) },
    query: new URLSearchParams(),
    url: "http://localhost/api/test",
    headers: new Map(),
    json: async () => {
      if (body === undefined) throw new SyntaxError("no body");
      return body;
    },
  };
}
const call = (route, ...args) => routes[route].handler(request(...args), context);
const writes = () => dbCalls.filter((c) => /^\s*(INSERT|UPDATE|DELETE|WITH)/i.test(c.sql));

beforeEach(() => {
  events = [];
  dbCalls = [];
  dbRespond = () => ({ rows: [], rowCount: 0 });
});

describe("reference data audit", () => {
  it("records who changed reference data", async () => {
    dbRespond = (sql) =>
      /DELETE FROM finish_normalization/i.test(sql) ? { rows: [{}], rowCount: 1 } : { rows: [], rowCount: 0 };

    const response = await call("admin-finish-normalization-item", "DELETE", { id: 3 });

    assert.ok(response.status < 300, `status ${response.status}`);
    assert.deepEqual(events, [
      {
        name: "reference_admin.changed",
        properties: { adminUserId: ADMIN, resource: "finish-normalizations", method: "DELETE", id: "3" },
      },
    ]);
  });

  it("records the id of a row it created", async () => {
    dbRespond = (sql) =>
      /INSERT INTO finish_normalization/i.test(sql)
        ? { rows: [{ finishNormalizationId: 12, sourceValue: "cream", normalizedFinishName: "creme" }], rowCount: 1 }
        : { rows: [{ name: "creme" }], rowCount: 1 };

    const response = await call("admin-finish-normalizations", "POST", {
      body: { sourceValue: "cream", normalizedFinishName: "creme" },
    });

    assert.equal(response.status, 201);
    assert.equal(events[0].properties.id, response.jsonBody.finishNormalizationId);
    assert.ok(events[0].properties.id);
  });

  it("records nothing for a read or a refused change", async () => {
    await call("admin-finishes", "GET");
    await call("admin-finish-item", "PUT", { id: "nope", body: {} });
    assert.deepEqual(events, []);
  });
});

describe("ingestion settings", () => {
  for (const [label, body] of [
    ["an unknown key", { detectHex: true, permission: "granted" }],
    ["a value that is not true or false", { detectHex: "no" }],
    ["an array", [true]],
    ["nothing to change", {}],
    ["null", null],
  ]) {
    it(`refuses ${label}`, async () => {
      const source = await call("ingestion-source-settings", "PATCH", { id: 3, body });
      const global = await call("ingestion-settings", "PATCH", { body });
      assert.equal(source.status, 400);
      assert.equal(global.status, 400);
      assert.equal(writes().length, 0);
      assert.deepEqual(events, []);
    });
  }

  it("answers 404 for a source that does not exist", async () => {
    const response = await call("ingestion-source-settings", "PATCH", { id: 999, body: { detectHex: false } });
    assert.equal(response.status, 404);
    assert.equal(writes().length, 0);
  });

  it("saves and records a source's switches", async () => {
    dbRespond = (sql) =>
      /^\s*SELECT metadata/i.test(sql) ? { rows: [{ metadata: {} }], rowCount: 1 } : { rows: [], rowCount: 1 };

    const response = await call("ingestion-source-settings", "PATCH", { id: 3, body: { detectHex: false } });

    assert.equal(response.status, 200);
    assert.equal(writes().length, 1);
    assert.deepEqual(events, [
      {
        name: "ingestion.source_settings_updated",
        properties: { adminUserId: ADMIN, dataSourceId: 3, detectHex: false },
      },
    ]);
  });

  it("saves and records the global switches", async () => {
    const response = await call("ingestion-settings", "PATCH", { body: { downloadImages: false } });

    assert.equal(response.status, 200);
    assert.deepEqual(events, [
      { name: "ingestion.settings_updated", properties: { adminUserId: ADMIN, downloadImages: false } },
    ]);
  });
});
