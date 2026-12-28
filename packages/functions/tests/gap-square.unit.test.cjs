/**
 * `?gap=` and `?availability=not-owned` on GET /api/polishes, and GET /api/catalog/gap-squares
 * (Gap Map, #993). No database: the db module is replaced by a recorder. The SQL itself is compared
 * with the shared rule in gap-square.e2e.test.cjs.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const routes = {};
let calls = [];
let rows = [];

function preload(resolvedPath, exports) {
  require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports };
}

preload(require.resolve("@azure/functions"), {
  app: { http: (name, opts) => (routes[name] = opts), storageQueue: () => {}, timer: () => {} },
  output: { storageQueue: (opts) => opts },
});
preload(path.resolve(__dirname, "../dist/lib/db.js"), {
  query: async (text, params) => {
    if (text.includes("FROM app_user")) {
      return { rows: [{ user_id: params[0] === "7" || params[0] === 7 ? 7 : 1, external_id: "ext-1", email: null, role: "user" }] };
    }
    if (text.includes("shade_source_product")) return { rows: [] };
    calls.push({ text, params });
    return { rows };
  },
  transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/gap-squares");
const { parseGapSquareFilter } = require("../dist/lib/gap-square");

const AUTH = { authorization: "Bearer dev:1" };
function get(route, url, headers = AUTH) {
  const request = {
    method: "GET",
    url: `http://localhost:7071/api/${url}`,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    params: {},
  };
  return routes[route].handler(request, { log: () => {}, error: () => {}, warn: () => {} });
}

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  calls = [];
  rows = [];
});
afterEach(() => {
  delete process.env.AUTH_DEV_BYPASS;
});

describe("parseGapSquareFilter", () => {
  const parse = (qs) => parseGapSquareFilter(new URLSearchParams(qs));
  it("is off when absent or blank", () => {
    assert.deepEqual(parse(""), { ok: true, square: null });
    assert.deepEqual(parse("gap=%20"), { ok: true, square: null });
  });
  it("accepts a square in any case", () => {
    assert.deepEqual(parse("gap=Reds:Dark"), { ok: true, square: "reds:dark" });
  });
  it("rejects anything else", () => {
    for (const value of ["reds", "reds:darkest", "mauves:dark", "reds:dark:x", "reds:dark' OR 1=1"]) {
      assert.equal(parse(new URLSearchParams({ gap: value }).toString()).ok, false, value);
    }
  });
});

describe("GET /api/polishes?gap=", () => {
  it("binds the square, leaves owned shades out and ranks by nearHex", async () => {
    const res = await get(
      "polishes-list",
      "polishes?gap=blues-teals:medium&availability=not-owned&category=color&nearHex=306B8C&pageSize=6"
    );
    assert.equal(res.status, 200);
    const { text, params } = calls[0];
    const placeholder = text.match(/\|\| ':' \|\| [\s\S]*? END\) = \$(\d+)/);
    assert.ok(placeholder, "the square is compared with a bound parameter");
    assert.equal(params[Number(placeholder[1]) - 1], "blues-teals:medium");
    assert.match(text, /\(ui\.status IS NULL OR ui\.status NOT IN \('owned', 'destash'\)\)/);
    assert.match(text, /ui\.user_id = \$1/);
    assert.equal(params[0], 1);
    const limit = text.match(/LIMIT \$(\d+) OFFSET \$(\d+)/);
    assert.equal(params[Number(limit[1]) - 1], 6);
    assert.match(text, /"colorDistance" ASC/);
  });
  it("answers 400 for a square that does not exist, without a query", async () => {
    const res = await get("polishes-list", "polishes?gap=reds:pale");
    assert.equal(res.status, 400);
    assert.match(res.jsonBody.error, /reds:dark/);
    assert.equal(calls.length, 0);
  });
  it("leaves the list alone without it", async () => {
    await get("polishes-list", "polishes?availability=owned");
    assert.doesNotMatch(calls[0].text, /atan2|NOT IN \('owned', 'destash'\)/);
  });
});

describe("GET /api/catalog/gap-squares", () => {
  it("needs a signed-in user", async () => {
    const res = await get("catalog-gap-squares", "catalog/gap-squares", {});
    assert.equal(res.status, 401);
    assert.equal(calls.length, 0);
  });
  it("answers every square, zero where the catalog has none, for the caller only", async () => {
    rows = [{ square: "reds:dark", available: 22, measured: 14 }];
    const res = await get("catalog-gap-squares", "catalog/gap-squares");
    assert.equal(res.status, 200);
    assert.equal(Object.keys(res.jsonBody.squares).length, 40);
    assert.deepEqual(res.jsonBody.squares["reds:dark"], { available: 22, measured: 14 });
    assert.deepEqual(res.jsonBody.squares["yellows-golds:dark"], { available: 0, measured: 0 });
    const { text, params } = calls[0];
    assert.deepEqual(params, [1]);
    assert.match(text, /ui\.user_id = \$1/);
    assert.match(text, /s\.created_by_user_id = \$1/, "private shades of other users stay out");
  });
});
