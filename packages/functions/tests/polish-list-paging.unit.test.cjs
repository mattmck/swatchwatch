/**
 * Paging of GET /api/polishes (#800): every sort ends with the shade id. Without it Postgres may
 * order tied rows (same brand, finish, status or import date) differently on each page, so paging
 * repeats some polishes and never returns others.
 *
 * Runs without a database: the db module is a recorder and the test asserts on the SQL text.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;
process.env.AUTH_DEV_BYPASS = "true";

const registeredRoutes = {};
const statements = [];

function preload(resolvedPath, exports) {
  require.cache[resolvedPath] = { id: resolvedPath, filename: resolvedPath, loaded: true, exports };
}

preload(require.resolve("@azure/functions"), {
  app: {
    http: (name, opts) => {
      registeredRoutes[name] = opts;
    },
    storageQueue: () => {},
    timer: () => {},
  },
  output: { storageQueue: (opts) => opts },
});
preload(path.resolve(__dirname, "../dist/lib/db.js"), {
  query: async (text) => {
    if (text.includes('AS "totalCount"')) statements.push(text);
    if (text.includes("COUNT(*) AS total")) return { rows: [{ total: "0" }] };
    if (text.includes("app_user")) return { rows: [{ user_id: 1, external_id: "dev", email: null, role: "user" }] };
    return { rows: [] };
  },
  transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/polishes");

async function listOrderBy(queryString) {
  statements.length = 0;
  const response = await registeredRoutes["polishes-list"].handler(
    {
      method: "GET",
      url: `http://localhost:7071/api/polishes${queryString}`,
      headers: new Map([["authorization", "Bearer dev:1"]]),
      params: {},
    },
    { log: () => {}, warn: () => {}, error: () => {} }
  );
  assert.equal(response.status, 200, JSON.stringify(response.jsonBody));
  assert.equal(statements.length, 1);
  // The page query's own ORDER BY is the last one (the swatch lookup has one too).
  const orderBy = statements[0].slice(statements[0].lastIndexOf("ORDER BY ") + "ORDER BY ".length);
  return orderBy.slice(0, orderBy.lastIndexOf("LIMIT")).trim();
}

describe("GET /api/polishes paging order", () => {
  for (const sortBy of ["status", "name", "brand", "finish", "collection", "createdAt", "rating", "unknown"]) {
    for (const sortOrder of ["asc", "desc"]) {
      it(`breaks ties by shade id for sortBy=${sortBy} ${sortOrder}`, async () => {
        const orderBy = await listOrderBy(`?sortBy=${sortBy}&sortOrder=${sortOrder}&page=2&pageSize=20`);
        assert.ok(orderBy.endsWith(`${sortOrder.toUpperCase()} NULLS LAST, s.shade_id ASC`), orderBy);
      });
    }
  }

  it("breaks ties by shade id for the default sort and for nearHex", async () => {
    assert.ok((await listOrderBy("")).endsWith("s.shade_id ASC"));
    assert.ok((await listOrderBy("?nearHex=C8102E")).endsWith("s.shade_id ASC"));
  });
});
