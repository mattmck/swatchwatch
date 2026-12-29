/**
 * Admin Barcodes tab routes (#1023) without a database: who may call them, what they accept, and
 * that sharing learned codes is off unless its setting says otherwise. The SQL itself runs in
 * tests/barcodes-admin.e2e.test.cjs.
 */
const { describe, it, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const registeredRoutes = {};
const calls = [];
const USERS = { 1: { user_id: 1, role: "user" }, 2: { user_id: 2, role: "admin" } };
/** Answers the statements a test cares about; everything else finds nothing. */
let answer = () => null;

async function run(sql, params = []) {
  const text = String(sql).replace(/\s+/g, " ");
  if (/FROM app_user WHERE user_id/i.test(text) || /FROM app_user u? ?WHERE/i.test(text)) {
    const user = USERS[Number(params[0])];
    return { rows: user ? [{ external_id: `dev-${user.user_id}`, email: null, ...user }] : [] };
  }
  calls.push({ sql: text, params });
  const rows = answer(text, params) ?? [];
  return { rows, rowCount: rows.length };
}

const mockModules = {
  "@azure/functions": { app: { http: (name, opts) => { registeredRoutes[name] = opts; } } },
  jose: { createRemoteJWKSet: () => () => {}, jwtVerify: async () => { throw new Error("invalid JWT"); } },
  "/lib/db": { query: run, transaction: (callback) => callback({ query: run }), getPool: () => ({}) },
};
mockModules["./db"] = mockModules["/lib/db"];
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || (key.startsWith("/") && request.endsWith(key))) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const { promotionMinUsers } = require("../dist/lib/barcodes-admin");
const { applyRuntimeOverrides } = require("../dist/lib/runtime-settings");
require("../dist/functions/barcodes-admin");

/** Loads the routes again as a host that the deploy started with this number (undefined = not set). */
function deployWith(minUsers) {
  if (minUsers === undefined) delete process.env.BARCODE_PROMOTION_MIN_USERS;
  else process.env.BARCODE_PROMOTION_MIN_USERS = minUsers;
  for (const name of ["lib/runtime-settings", "lib/barcodes-admin", "functions/barcodes-admin"]) {
    delete require.cache[require.resolve(`../dist/${name}`)];
  }
  require("../dist/functions/barcodes-admin");
}
const READS_SETTING = /FROM app_settings WHERE setting_key = \$1/;

const saved = { bypass: process.env.AUTH_DEV_BYPASS, min: process.env.BARCODE_PROMOTION_MIN_USERS };
beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  delete process.env.BARCODE_PROMOTION_MIN_USERS;
  calls.length = 0;
  answer = () => null;
});
afterEach(() => {
  for (const [key, value] of [["AUTH_DEV_BYPASS", saved.bypass], ["BARCODE_PROMOTION_MIN_USERS", saved.min]]) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});
after(() => {
  Module._resolveFilename = originalResolve;
  for (const id of Object.keys(mockModules)) delete require.cache[id];
});

const READS = ["coverage", "lookup", "candidates", "conflicts"];
const WRITES = ["move", "retire", "promote", "dismiss"];
const GTIN = "4006381333931";

function call(name, { token = "dev:2", query = "", body } = {}) {
  const route = registeredRoutes[`barcodes-admin-${name}`];
  const headers = new Map(token ? [["authorization", `Bearer ${token}`]] : []);
  return route.handler(
    {
      method: route.methods[0],
      url: `http://localhost:7071/api/${route.route}${query}`,
      params: {},
      headers: { get: (key) => headers.get(key.toLowerCase()) ?? null },
      json: async () => body,
    },
    { log: () => {}, warn: () => {}, error: () => {} }
  );
}

describe("barcodes-admin routes", () => {
  it("are registered with OPTIONS under their own names", () => {
    for (const name of READS) assert.deepEqual(registeredRoutes[`barcodes-admin-${name}`].methods, ["GET", "OPTIONS"]);
    for (const name of WRITES) assert.deepEqual(registeredRoutes[`barcodes-admin-${name}`].methods, ["POST", "OPTIONS"]);
    for (const name of [...READS, ...WRITES]) {
      assert.equal(registeredRoutes[`barcodes-admin-${name}`].route, `barcodes-admin/${name}`);
    }
  });

  it("answer 401 without a token and 403 to a user who is no admin, before any barcode is read", async () => {
    for (const name of [...READS, ...WRITES]) {
      assert.equal((await call(name, { token: null, body: {} })).status, 401, name);
      assert.equal((await call(name, { token: "dev:1", body: {} })).status, 403, name);
    }
    assert.deepEqual(calls, []);
  });
});

describe("GET /api/barcodes-admin/lookup", () => {
  it("looks a code up by the keys a scan uses, whatever the spelling", async () => {
    for (const typed of ["036000291452", "36000291452", "0036000291452", "00036000291452", "0-36000-29145-2"]) {
      calls.length = 0;
      const res = await call("lookup", { query: `?code=${encodeURIComponent(typed)}` });
      assert.equal(res.status, 200, typed);
      assert.deepEqual(res.jsonBody.codes, [{ gtin: "0036000291452", checkDigitValid: true, shared: null, learned: [] }]);
      assert.ok(calls[0].params[0].includes("0036000291452"));
    }
  });

  it("refuses an empty, an overlong and a meaningless code", async () => {
    for (const code of ["", "  ", "1".repeat(41), "SKU-1", "12345"]) {
      assert.equal((await call("lookup", { query: `?code=${encodeURIComponent(code)}` })).status, 400, code);
    }
  });
});

describe("sharing learned codes", () => {
  it("is off unless the setting is a whole number from 2 to 1000", () => {
    for (const raw of [undefined, "", " ", "0", "1", "-3", "2.5", "three", "1001", "true"]) {
      assert.equal(promotionMinUsers({ BARCODE_PROMOTION_MIN_USERS: raw }), null, String(raw));
    }
    assert.equal(promotionMinUsers({ BARCODE_PROMOTION_MIN_USERS: " 3 " }), 3);
    assert.equal(promotionMinUsers({ BARCODE_PROMOTION_MIN_USERS: "2" }), 2);
  });

  it("off: lists nothing without reading a learned code, and refuses to promote or dismiss", async () => {
    for (const [name, list] of [["candidates", "candidates"], ["conflicts", "conflicts"]]) {
      assert.deepEqual((await call(name)).jsonBody, { minUsers: null, page: 1, pageSize: 25, total: 0, [list]: [] });
    }
    for (const name of ["promote", "dismiss"]) {
      const res = await call(name, { body: { gtin: GTIN, shadeId: 5, userCount: 9 } });
      assert.equal(res.status, 409);
      assert.equal(res.jsonBody.code, "promotion_off");
    }
    assert.deepEqual(calls.map(({ sql, params }) => [READS_SETTING.test(sql), params]), [[true, ["runtime:BARCODE_PROMOTION_MIN_USERS"]]]);
  });

  it("follows an override from the Settings tab from one request to the next", async () => {
    answer = (sql) => (/count\(\*\)::int AS total/.test(sql) ? [{ total: 0 }] : null);
    for (const [stored, minUsers] of [["3", 3], ["5", 5], ["0", null], ["lots", null]]) {
      applyRuntimeOverrides(new Map([["BARCODE_PROMOTION_MIN_USERS", stored]]));
      assert.equal((await call("candidates")).jsonBody.minUsers, minUsers, stored);
    }
  });

  it("on: refuses a candidate whose polish or count is no longer what the admin saw, and writes nothing", async () => {
    deployWith("3");
    answer = (sql) => (/FROM candidate c/.test(sql) ? [{ gtin: GTIN, userCount: 4, retiredAt: null, shadeId: "5", brand: "OPI", name: "X", active: true }] : null);
    for (const body of [{ gtin: GTIN, shadeId: 5, userCount: 3 }, { gtin: GTIN, shadeId: 6, userCount: 4 }]) {
      for (const name of ["promote", "dismiss"]) {
        const res = await call(name, { body });
        assert.equal(res.status, 409);
        assert.equal(res.jsonBody.code, "candidate_changed");
      }
    }
    assert.ok(calls.every(({ sql }) => !/\b(INSERT|UPDATE|DELETE)\b/.test(sql)), JSON.stringify(calls));
  });

  describe("on an instance that has not loaded the overrides", () => {
    const body = { gtin: GTIN, shadeId: 5, userCount: 3 };
    const promoteWith = async (deployed, readSetting) => {
      deployWith(deployed);
      calls.length = 0;
      answer = (sql) => (READS_SETTING.test(sql) ? readSetting() : null);
      const { status, jsonBody } = await call("promote", { body });
      return { status, code: jsonBody.code, asked: calls.find(({ sql }) => /FROM candidate c/.test(sql))?.params[0] };
    };

    it("sharing an admin switched off stays off, whatever the deploy set", async () => {
      for (const stored of ["0", "lots", "1", null]) {
        const refused = await promoteWith("3", () => [{ setting_value: stored }]);
        assert.deepEqual(refused, { status: 409, code: "promotion_off", asked: undefined }, String(stored));
      }
    });

    it("the stored number is used, and the deployed one only when none is stored", async () => {
      const asked = async (...args) => (await promoteWith(...args)).asked;
      assert.equal(await asked("0", () => [{ setting_value: "3" }]), 3);
      assert.equal(await asked("4", () => []), 4);
      assert.equal(await asked(undefined, () => []), undefined);
    });

    it("an override that was removed but is still applied here does not share either", async () => {
      deployWith("0");
      process.env.BARCODE_PROMOTION_MIN_USERS = "3";
      assert.equal((await call("promote", { body })).jsonBody.code, "promotion_off");
    });

    it("nothing is shared when the stored number cannot be read", async () => {
      const failed = await promoteWith("3", () => {
        throw new Error("connection lost");
      });
      assert.deepEqual(failed, { status: 500, code: undefined, asked: undefined });
    });
  });
});

describe("write bodies", () => {
  const expected = { gtin: GTIN, expectedShadeId: 7, expectedRetired: false };
  const bad = {
    move: [{}, { ...expected }, { ...expected, shadeId: "5" }, { ...expected, shadeId: 0 }, { ...expected, shadeId: 5, expectedRetired: undefined }],
    retire: [{}, { gtin: GTIN }, { ...expected, gtin: "" }, { ...expected, gtin: 5 }, { ...expected, gtin: "1".repeat(41) }, { ...expected, expectedShadeId: undefined }, { ...expected, expectedShadeId: 1.5 }],
    promote: [{}, { gtin: GTIN, shadeId: 5 }, { gtin: GTIN, shadeId: 5, userCount: 0 }],
    dismiss: [{ gtin: GTIN, userCount: 3 }],
  };
  for (const [name, bodies] of Object.entries(bad)) {
    it(`${name} refuses a body that is incomplete or of the wrong type`, async () => {
      for (const body of bodies) assert.equal((await call(name, { body })).status, 400, JSON.stringify(body));
      assert.deepEqual(calls, []);
    });
  }

  it("a code that is not shared is 404, and one that changed since is 409", async () => {
    const missing = await call("retire", { body: expected });
    assert.deepEqual([missing.status, missing.jsonBody.code], [404, "barcode_not_shared"]);
    answer = (sql) => {
      if (/FROM barcode WHERE gtin = \$1 FOR UPDATE$/.test(sql)) return [{ barcodeId: "1" }];
      return /WHERE bc\.barcode_id = \$1/.test(sql)
        ? [{ barcodeId: "1", source: "ingestion", externalProductId: null, retired: false, shadeId: "8", brand: "OPI", name: "Y", active: true }]
        : null;
    };
    const changed = await call("retire", { body: expected });
    assert.deepEqual([changed.status, changed.jsonBody.code], [409, "barcode_changed"]);
    assert.ok(calls.every(({ sql }) => !/\b(INSERT|UPDATE barcode|DELETE)\b/.test(sql)));
  });
});
