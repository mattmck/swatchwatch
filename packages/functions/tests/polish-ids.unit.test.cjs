/**
 * GET /api/polishes/ids (#1134): everything a list finds, by id. It has to find what the page finds, so its WHERE
 * and its parameters are compared with those of the page for every filter there is. No database: the db module is
 * replaced by a recorder. Two users on a real one: storage-places.e2e.test.cjs.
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
    if (text.includes("FROM app_user")) return { rows: [{ user_id: 7, external_id: "ext-7", email: null, role: "user" }] };
    if (!text.includes("FROM shade s")) return { rows: [] };
    calls.push({ text, params });
    return { rows };
  },
  transaction: async (run) => run({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/polishes");
const { POLISH_IDS_MAX } = require("swatchwatch-shared");

function get(id, query, headers = { authorization: "Bearer dev:7" }) {
  const request = {
    method: "GET",
    url: `http://localhost:7071/api/polishes${id ? `/${id}` : ""}?${query}`,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    params: id ? { id } : {},
  };
  return routes["polishes-list"].handler(request, { log: () => {}, error: () => {}, warn: () => {} });
}

/** The filter of a query and what is bound in it, whatever is selected around it. */
function filterOf({ text, params }) {
  const [, where] = /WHERE ([\s\S]*?)\n\s*ORDER BY ([^\n]*)/.exec(text.slice(text.lastIndexOf("COUNT(*) OVER()")));
  const last = Math.max(...[...where.matchAll(/\$(\d+)/g)].map((match) => Number(match[1])));
  return { where, bound: params.slice(0, last) };
}

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  calls = [];
  rows = [];
});
afterEach(() => {
  delete process.env.AUTH_DEV_BYPASS;
});

describe("GET /api/polishes/ids", () => {
  for (const query of [
    "",
    "search=big%20apple",
    "brand=OPI",
    "finish=creme",
    "finishes=glitter,shimmer",
    "scope=collection",
    "availability=not-owned",
    "status=owned,destash",
    "untried=true",
    "tags=summer",
    "family=red,pink",
    "category=topper",
    "tone=cool",
    "gap=reds:dark",
    "place=31",
    "place=none",
    "nearHex=306B8C&within=0.1",
    "status=owned&place=31&search=red&finish=creme&family=red&category=color&tone=warm&untried=true&tags=a",
  ]) {
    it(`finds what the page finds: ${query || "no filter"}`, async () => {
      assert.equal((await get(null, query)).status, 200);
      assert.equal((await get("ids", query)).status, 200);
      assert.equal(calls.length, 2);
      const [page, ids] = calls.map(filterOf);
      assert.deepEqual(ids, page);
      assert.match(calls[1].text, /ui\.user_id = \$1/);
      assert.equal(calls[1].params[0], 7);
    });
  }

  it("has the order of the list, and settles ties the same way", async () => {
    await get("ids", "sortBy=brand&sortOrder=asc");
    assert.match(calls[0].text, /ORDER BY b\.name_canonical ASC NULLS LAST, s\.shade_id ASC/);
  });

  it("answers ids and how many there are, and nothing else of a polish", async () => {
    rows = [{ id: "5", totalCount: "412" }, { id: "9", totalCount: "412" }];
    assert.deepEqual((await get("ids", "limit=2")).jsonBody, { ids: ["5", "9"], total: 412 });
    assert.equal(calls[0].params.at(-1), 2);
    assert.doesNotMatch(calls[0].text, /ui\.notes|storage_url|purchase_price/);
    rows = [];
    assert.deepEqual((await get("ids", "")).jsonBody, { ids: [], total: 0 });
  });

  it("never sends more than there is a limit for", async () => {
    for (const [limit, sent] of [["", POLISH_IDS_MAX], ["999999", POLISH_IDS_MAX], ["-3", 1], ["x", POLISH_IDS_MAX]]) {
      calls = [];
      await get("ids", `limit=${limit}`);
      assert.equal(calls[0].params.at(-1), sent, limit);
    }
  });

  it("refuses a filter the list refuses, before any query", async () => {
    for (const query of ["status=mine", "place=bin", "family=reddish", "category=shoes", "gap=reds", "within=0.1"]) {
      assert.equal((await get("ids", query)).status, 400, query);
    }
    assert.deepEqual(calls, []);
  });

  it("needs a signed-in user", async () => {
    assert.equal((await get("ids", "", {})).status, 401);
    assert.deepEqual(calls, []);
  });
});
