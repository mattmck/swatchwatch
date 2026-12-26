/** What the polish, catalog, dupes and mani routes accept (body size, field types and lengths, ids, paging), and the list query's shape. */
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { HttpRequest } = require("@azure/functions");

process.env.AUTH_DEV_BYPASS = "true";
for (const name of ["WEBSITE_INSTANCE_ID", "WEBSITE_HOSTNAME", "REDIS_URL", "REDIS_KEY"]) delete process.env[name];

const routes = new Map();
let statements = [];
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@azure/functions") {
    return { app: { http: (name, options) => routes.set(name, options.handler), timer() {}, storageQueue() {} } };
  }
  if (/(^|\/)db$/.test(request) && parent?.filename.includes("dist")) {
    return {
      query: async (text, params) => {
        if (/FROM app_user/.test(text)) return { rows: [{ user_id: "1", external_id: "e", email: null, role: "user" }] };
        statements.push({ text, params });
        return { rows: [], rowCount: 0 };
      },
      transaction: async () => assert.fail("a refused request must not open a transaction"),
    };
  }
  return realLoad.call(this, request, parent, isMain);
};
require("../dist/functions/catalog");
for (const file of ["polishes", "dupes", "manicures", "voice"]) require(`../dist/functions/${file}`);
const { MAX_JSON_BODY_BYTES } = require("../dist/lib/request-body");
const limits = require("../dist/lib/polish-request");
Module._load = realLoad;

const context = { log() {}, warn() {}, error() {}, invocationId: "test" };
function call(route, { method = "GET", path = "/x", params = {}, body, headers = {} } = {}) {
  const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  const request = new HttpRequest({
    method,
    url: `http://localhost:7071/api${path}`,
    params,
    headers: { authorization: "Bearer dev:1", ...headers },
    ...(text === undefined ? {} : { body: { string: text } }),
  });
  return routes.get(route)(request, context);
}
const create = (body) => call("polishes-create", { method: "POST", body });
const valid = { brand: "OPI", name: "Big Apple Red" };

beforeEach(() => {
  statements = [];
});

describe("polish bodies", () => {
  for (const [label, body, pattern] of [
    ["invalid JSON", "{", /valid JSON/],
    ["null", "null", /JSON object/],
    ["an array", "[]", /JSON object/],
    ["a brand that is not text", { ...valid, brand: { a: 1 } }, /brand must be text/],
    ["a name over the limit", { ...valid, name: "n".repeat(limits.POLISH_NAME_MAX_LENGTH + 1) }, /name must be at most/],
    ["a NUL character", { ...valid, notes: "a\u0000b" }, /notes contains/],
    ["a hex that is not a color", { ...valid, vendorHex: "red" }, /vendorHex must be/],
    ["a negative quantity", { ...valid, quantity: -1 }, /quantity must be/],
    ["a fractional quantity", { ...valid, quantity: 1.5 }, /quantity must be/],
    ["a day the calendar does not have", { ...valid, purchaseDate: "2026-02-30" }, /purchaseDate must be/],
    ["tags that are not a list", { ...valid, tags: "red" }, /tags must be a list/],
    ["too many tags", { ...valid, tags: Array(limits.POLISH_MAX_TAGS + 1).fill("a") }, /tags can have/],
    ["a shade id too large to exist", { shadeId: "9".repeat(20) }, /Invalid shadeId/],
  ]) {
    it(`answers 400 to ${label}, before any query`, async () => {
      const res = await create(body);
      assert.equal(res.status, 400);
      assert.match(res.jsonBody.error, pattern);
      assert.deepEqual(statements, []);
    });
  }

  it("answers 400 to the same fields on update", async () => {
    const res = await call("polishes-mutate", { method: "PUT", params: { id: "5" }, body: { quantity: -1 } });
    assert.equal(res.status, 400);
  });

  it("answers 413 to a body over the limit, with or without a Content-Length", async () => {
    const big = JSON.stringify({ ...valid, notes: "x".repeat(MAX_JSON_BODY_BYTES) });
    for (const headers of [{}, { "content-length": String(big.length) }]) {
      for (const [route, method, params] of [
        ["polishes-create", "POST", {}],
        ["polishes-mutate", "PUT", { id: "5" }],
        ["polishes-dupes-batch", "POST", {}],
        ["manicures-create", "POST", {}],
      ]) {
        assert.equal((await call(route, { method, params, headers, body: big })).status, 413, route);
      }
    }
  });

  it("accepts what the web and mobile forms send", () => {
    const body = {
      ...valid,
      color: "",
      vendorHex: "#e0457b",
      detectedHex: null,
      finish: "",
      finishes: ["creme"],
      collection: undefined,
      quantity: 0,
      purchaseDate: "2026-03-04T00:00:00.000Z",
      expirationDate: null,
      tags: ["fall, office"],
      notes: "It's a ♥",
    };
    assert.equal(limits.parsePolishBody(body), body);
  });
});

describe("ids, paging and search text", () => {
  it("answers 400 to an id that is not a plain number", async () => {
    for (const id of ["12abc", "9".repeat(20), "0", "-1"]) {
      assert.equal((await call("polishes-list", { params: { id } })).status, 400, id);
      assert.equal((await call("catalog-shade", { params: { id } })).status, 400, id);
    }
    assert.deepEqual(statements, []);
  });

  it("falls back to the first page, default size and default order", async () => {
    const res = await call("polishes-list", { path: "/polishes?page=x&pageSize=y&sortBy=constructor" });
    assert.equal(res.status, 200);
    assert.deepEqual([res.jsonBody.page, res.jsonBody.pageSize], [1, 50]);
    assert.match(statements[0].text, /ORDER BY COALESCE\(ui\.created_at, s\.created_at\) DESC/);
  });

  it("compares only the start of a long search text", async () => {
    const q = "a".repeat(5_000);
    await call("catalog-search", { path: `/catalog/search?q=${q}`, headers: { "x-forwarded-for": "10.0.0.1" } });
    await call("polishes-list", { path: `/polishes?search=${q}` });
    assert.equal(statements[0].params[0].length, limits.SEARCH_TEXT_MAX_LENGTH);
    assert.equal(statements[1].params[1].length, limits.SEARCH_TEXT_MAX_LENGTH + 2); // the two wildcards
  });
});

describe("polish list query", () => {
  it("looks up photos only for the page, and settles ties by shade id", async () => {
    for (const query of ["sortBy=rating&sortOrder=desc", "nearHex=E0457B"]) {
      statements = [];
      await call("polishes-list", { path: `/polishes?${query}` });
      const [, inner, outer] = /FROM \(([\s\S]*?)\) AS page([\s\S]*)/.exec(statements[0].text);
      assert.doesNotMatch(inner, /swatch|image_asset/, query);
      assert.match(inner, /LIMIT \$\d+ OFFSET \$\d+/);
      assert.match(outer, /JOIN image_asset/);
      const orderBy = (sql) => sql.slice(sql.lastIndexOf("ORDER BY")).split(/LIMIT \$/)[0].trim();
      assert.match(orderBy(inner), /, s\.shade_id (ASC|DESC)$/);
      assert.equal(orderBy(outer), orderBy(inner), "the page keeps its order");
    }
  });
});

describe("catalog search rate limit", () => {
  it("answers 429 with Retry-After once one address has used its burst; others are unaffected", async () => {
    const search = (ip) => call("catalog-search", { path: "/catalog/search?q=red", headers: { "x-forwarded-for": ip } });
    let last;
    for (let i = 0; i < 80 && last?.status !== 429; i += 1) last = await search("10.0.0.2");
    assert.equal(last.status, 429);
    assert.ok(Number(new Headers(last.headers).get("Retry-After")) >= 1);
    assert.equal((await search("10.0.0.3")).status, 200);
  });
});
