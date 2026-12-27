/**
 * Finishes the AI read from a photo (`shade.detected_finishes`) in the polish list, the detail page
 * and photo match: only for a shade with no finish of its own. The db module is replaced by a
 * recorder; `detected-finishes.e2e.test.cjs` runs the SQL.
 */
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const routes = {};
let queryMock = async () => ({ rows: [] });

function preload(resolvedPath, exports) {
  require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports };
}

preload(require.resolve("@azure/functions"), {
  app: { http: (name, opts) => (routes[name] = opts), storageQueue: () => {}, timer: () => {} },
  output: { storageQueue: (opts) => opts },
});
preload(path.resolve(__dirname, "../dist/lib/db.js"), {
  query: (...args) => queryMock(...args),
  transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/polishes");
const { DETECTED_FINISHES_SQL, finishFilterSql } = require("../dist/lib/detected-finishes");
const { buildMatchCandidateWhere } = require("../dist/lib/match-image-query");

afterEach(() => {
  queryMock = async () => ({ rows: [] });
  delete process.env.AUTH_DEV_BYPASS;
});

async function list(search) {
  process.env.AUTH_DEV_BYPASS = "true";
  const calls = [];
  queryMock = async (text, params) => {
    if (text.includes("FROM app_user")) return { rows: [{ user_id: 1, external_id: "ext-1", email: null, role: "user" }] };
    calls.push({ text, params });
    return { rows: [] };
  };
  const response = await routes["polishes-list"].handler(
    {
      method: "GET",
      url: `http://localhost/api/polishes?${search}`,
      headers: { get: (name) => (name.toLowerCase() === "authorization" ? "Bearer dev:1" : null) },
      params: {},
      json: async () => undefined,
    },
    { log: () => {}, error: () => {}, warn: () => {} }
  );
  assert.equal(response.status, 200);
  return calls.find((call) => call.text.includes("FROM shade s"));
}

describe("finishes read from a photo", () => {
  it("are a column of their own in the polish list", async () => {
    const { text } = await list("page=1");
    assert.ok(text.includes(`${DETECTED_FINISHES_SQL} AS "detectedFinishes"`));
  });

  it("are found by the finish filter of the list and of photo match", async () => {
    const { text, params } = await list("finish=shimmer");
    const at = params.findIndex((param) => Array.isArray(param) && param.includes("shimmer")) + 1;
    assert.ok(text.includes(finishFilterSql(`$${at}`, `$${at + 1}`)));

    const { where } = buildMatchCandidateWhere(
      { scope: "catalog", canonicalFinishes: ["shimmer"], legacyFinishes: ["shimmer"], families: [] },
      "(visible)"
    );
    assert.ok(where.includes(finishFilterSql("$2", "$3")));
  });

  it("sort by the finish that is shown", async () => {
    const { text } = await list("sortBy=finish");
    assert.match(text, /ORDER BY COALESCE\(s\.finishes\[1\], NULLIF\(s\.finish, ''\), \(CASE[\s\S]+?END\)\[1\], ''\)/);
  });
});
