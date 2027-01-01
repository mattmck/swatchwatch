/**
 * GET /api/catalog/nearest-colors (Color Search's "Have / Buy", #1040). No database: the db module is
 * replaced by a recorder. The answers themselves are checked on a live host in api.test.cjs and
 * access-control.e2e.test.cjs.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const routes = {};
let calls = [];
let answer = async () => ({ rows: [] });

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
      return { rows: [{ user_id: 7, external_id: "ext-7", email: null, role: "user" }] };
    }
    if (text.includes("FROM finish_type")) return { rows: [] };
    calls.push({ text, params });
    return answer();
  },
  transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/nearest-colors");
const { NEAREST_COLORS_MAX, hexToOklab } = require("swatchwatch-shared");

function get(query, headers = { authorization: "Bearer dev:7" }) {
  const request = {
    method: "GET",
    url: `http://localhost:7071/api/catalog/nearest-colors${query}`,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    params: {},
  };
  return routes["catalog-nearest-colors"].handler(request, { log: () => {}, error: () => {}, warn: () => {} });
}

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  calls = [];
  answer = async () => ({ rows: [] });
});
afterEach(() => {
  delete process.env.AUTH_DEV_BYPASS;
});

describe("GET /api/catalog/nearest-colors", () => {
  it("needs a signed-in user", async () => {
    assert.equal((await get("?hex=6A4AD6", {})).status, 401);
    assert.equal(calls.length, 0);
  });

  it("asks once for every color, each ranked on its own, over what the caller may see and does not own", async () => {
    const res = await get("?hex=6a4ad6,%23C4113C");
    assert.equal(res.status, 200);
    assert.equal(calls.length, 1);
    const { text, params } = calls[0];
    const labs = ["#6A4AD6", "#C4113C"].map(hexToOklab);
    assert.deepEqual(params, [
      7,
      ["#6A4AD6", "#C4113C"],
      labs.map((lab) => lab.L),
      labs.map((lab) => lab.a),
      labs.map((lab) => lab.b),
    ]);
    assert.match(text, /LEFT JOIN LATERAL/);
    assert.match(text, /LIMIT 1/);
    assert.match(text, /AND ui\.user_id = \$1/);
    assert.match(text, /s\.status <> 'user_submitted' OR s\.created_by_user_id = \$1/, "private shades of others stay out");
    assert.match(text, /\(ui\.status IS NULL OR ui\.status NOT IN \('owned', 'destash'\)\)/);
    assert.match(text, /s\.product_category = 'color'/);
    // Never a color guessed from the name (#929).
    assert.match(text, /IS NULL THEN 1\s+ELSE 0\s+END = 0/);
  });

  it("answers the nearest one however far it is, and null only when there is none", async () => {
    answer = async () => ({
      rows: [
        { target: "#5FE3FF", shadeId: "12", brand: "Essie", name: "Riviera Rush", hex: "#4ed1e0", distance: 0.31 },
        { target: "#6A4AD6", shadeId: null, brand: null, name: null, hex: null, distance: null },
      ],
    });
    assert.deepEqual((await get("?hex=5FE3FF,6A4AD6")).jsonBody, {
      colors: [
        { hex: "#5FE3FF", nearest: { shadeId: "12", brand: "Essie", name: "Riviera Rush", hex: "#4ED1E0", distance: 0.31 } },
        { hex: "#6A4AD6", nearest: null },
      ],
    });
  });

  it("binds brand and finish the way the list does", async () => {
    await get("?hex=6A4AD6&brand=Holo%20Taco&finish=Creme");
    const { text, params } = calls[0];
    const brand = /LOWER\(TRIM\(b\.name_canonical\)\) = \$(\d+)/.exec(text);
    assert.equal(params[Number(brand[1]) - 1], "holo taco");
    const highest = Math.max(...[...text.matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    assert.equal(highest, params.length, "every placeholder has its value");
    assert.deepEqual(params.at(-2), ["creme"]);
  });

  it("answers 400 for no color, a bad color or too many, without a query", async () => {
    const many = Array.from({ length: NEAREST_COLORS_MAX + 1 }, (_, i) => i.toString(16).padStart(6, "0"));
    for (const [query, error] of [["", /at least one/], ["?hex=pink", /Invalid hex: pink/], [`?hex=${many}`, /at most 128/]]) {
      const res = await get(query);
      assert.equal(res.status, 400, query.slice(0, 20));
      assert.match(res.jsonBody.error, error);
    }
    assert.equal((await get(`?hex=${many.slice(1)}`)).status, 200);
    assert.equal(calls.length, 1);
  });
});
