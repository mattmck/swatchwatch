/** GET /api/catalog/stats: anonymous totals and a color sample for the landing page, counted at most once an hour per instance. */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const FILE = path.join(__dirname, "../dist/functions/catalog-stats.js");
const originalLoad = Module._load;
const originalNow = Date.now;
// The second row has more than the page may have, as a careless SELECT would return it.
const SAMPLE = [
  { hex: "#C8102E", finishes: ["creme"] },
  { hex: "#1B1B1B", finishes: null, shade_id: 7, name: "Secret" },
];
let route;
let queries;
let answer;

const call = (method = "GET") =>
  route.handler(
    { method, url: "http://localhost/api/catalog/stats", headers: new Headers(), query: new URLSearchParams(), params: {} },
    { log() {}, error() {}, warn() {} }
  );

beforeEach(() => {
  queries = [];
  answer = async (sql) => ({ rows: /COUNT\(DISTINCT s.brand_id\)/.test(sql) ? [{ brands: 129, shades: 14487 }] : SAMPLE });
  Module._load = function (request, parent, isMain) {
    if (request === "@azure/functions") return { app: { http: (name, options) => (route = { name, ...options }) } };
    if (request === "../lib/db") {
      return {
        query: (sql, params) => {
          queries.push({ sql, params });
          return answer(sql);
        },
      };
    }
    return originalLoad.call(this, request, parent, isMain);
  };
  delete require.cache[require.resolve(FILE)];
  require(FILE);
});

afterEach(() => {
  Module._load = originalLoad;
  Date.now = originalNow;
});

describe("GET /api/catalog/stats", () => {
  it("is an anonymous GET with OPTIONS", async () => {
    assert.deepEqual(route.methods, ["GET", "OPTIONS"]);
    assert.equal(route.route, "catalog/stats");
    assert.equal((await call("OPTIONS")).status, 204);
    assert.equal(queries.length, 0);
  });

  it("answers two totals and the colors with their finishes, nothing else, cacheable for an hour", async () => {
    const response = await call();
    assert.equal(response.status, 200);
    assert.deepEqual(response.jsonBody, {
      brands: 129,
      shades: 14487,
      colors: [
        { hex: "#C8102E", finishes: ["creme"] },
        { hex: "#1B1B1B", finishes: [] },
      ],
    });
    assert.match(JSON.stringify(response.headers), /public, max-age=3600/);
  });

  it("counts active shades without accessories, and reads no user table", async () => {
    await call();
    assert.match(queries[0].sql, /status = 'active'/);
    assert.match(queries[0].sql, /product_category <> 'accessory'/);
    for (const { sql } of queries) assert.doesNotMatch(sql, /user_|app_user|inventory/);
  });

  it("samples colors of active color polishes, and none guessed from a name", async () => {
    await call();
    assert.match(queries[1].sql, /status = 'active'/);
    assert.match(queries[1].sql, /product_category = 'color'/);
    assert.doesNotMatch(queries[1].sql, /name_hex|shade_name/);
  });

  it("counts once for many visitors at once, and counts again after an hour", async () => {
    await Promise.all([call(), call(), call()]);
    await call();
    assert.equal(queries.length, 2);
    const later = originalNow() + 61 * 60 * 1000;
    Date.now = () => later;
    await call();
    assert.equal(queries.length, 4);
  });

  it("does not keep a failure", async () => {
    answer = async () => {
      throw new Error("down");
    };
    assert.equal((await call()).status, 500);
    answer = async (sql) => ({ rows: /COUNT\(DISTINCT s.brand_id\)/.test(sql) ? [{ brands: 1, shades: 2 }] : [] });
    assert.deepEqual((await call()).jsonBody, { brands: 1, shades: 2, colors: [] });
  });
});
