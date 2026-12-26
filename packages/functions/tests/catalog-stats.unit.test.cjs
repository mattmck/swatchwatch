/** GET /api/catalog/stats: anonymous totals for the landing page, counted at most once an hour per instance. */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const FILE = path.join(__dirname, "../dist/functions/catalog-stats.js");
const originalLoad = Module._load;
const originalNow = Date.now;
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
  answer = async () => ({ rows: [{ brands: 129, shades: 14487 }] });
  Module._load = function (request, parent, isMain) {
    if (request === "@azure/functions") return { app: { http: (name, options) => (route = { name, ...options }) } };
    if (request === "../lib/db") {
      return {
        query: (sql, params) => {
          queries.push({ sql, params });
          return answer();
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

  it("answers the two totals and nothing else, cacheable for an hour", async () => {
    const response = await call();
    assert.equal(response.status, 200);
    assert.deepEqual(response.jsonBody, { brands: 129, shades: 14487 });
    assert.match(JSON.stringify(response.headers), /public, max-age=3600/);
  });

  it("counts active shades without accessories, and reads no user table", async () => {
    await call();
    assert.match(queries[0].sql, /status = 'active'/);
    assert.match(queries[0].sql, /product_category <> 'accessory'/);
    assert.doesNotMatch(queries[0].sql, /user_|app_user|inventory/);
  });

  it("runs one query for many visitors at once, and counts again after an hour", async () => {
    await Promise.all([call(), call(), call()]);
    await call();
    assert.equal(queries.length, 1);
    const later = originalNow() + 61 * 60 * 1000;
    Date.now = () => later;
    await call();
    assert.equal(queries.length, 2);
  });

  it("does not keep a failure", async () => {
    answer = async () => {
      throw new Error("down");
    };
    assert.equal((await call()).status, 500);
    answer = async () => ({ rows: [{ brands: 1, shades: 2 }] });
    assert.deepEqual((await call()).jsonBody, { brands: 1, shades: 2 });
  });
});
