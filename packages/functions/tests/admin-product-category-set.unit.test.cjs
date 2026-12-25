const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// PUT shades-admin/{id}/product-category returns a shade to the catalog only when it was
// excluded for being an accessory (#694).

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
registerMock("@azure/functions", { app: { http: (name, opts) => (routes[name] = opts) } });
registerMock("lib/auth", { withAdmin: (handler) => (request, context) => handler(request, context, 7) });
registerMock("lib/http", { withCors: (handler) => handler });
registerMock("lib/polish-cache", { invalidateCatalogWideCaches: async () => {} });
registerMock("lib/telemetry", { trackEvent: () => {}, trackException: () => {}, trackMetric: () => {} });

let shade;
let lastExclusion;
const client = {
  query: async (sql) => {
    if (/FROM shade_category_change/i.test(sql)) return { rows: lastExclusion ? [lastExclusion] : [] };
    if (/FROM shade\b/i.test(sql)) return { rows: [shade] };
    return { rows: [], rowCount: 1 };
  },
};
registerMock("lib/db", { query: client.query, transaction: async (work) => work(client) });

require("../dist/functions/admin-product-category");

async function setCategory(productCategory) {
  const response = await routes["admin-product-category-set"].handler(
    { params: { id: "5" }, text: async () => JSON.stringify({ productCategory }) },
    { log: () => {}, error: () => {} }
  );
  assert.equal(response.status, 200);
  return response.jsonBody.status;
}

beforeEach(() => {
  shade = { productCategory: "accessory", productCategorySource: "rule", status: "excluded" };
  lastExclusion = null;
});

describe("setting the category of an excluded shade", () => {
  it("restores one the category backfill excluded", async () => {
    lastExclusion = { source: "backfill", after: { status: "excluded" } };
    assert.equal(await setCategory("topper"), "active");
  });

  it("restores one an admin excluded by marking it an accessory", async () => {
    lastExclusion = { source: "admin", after: { status: "excluded", productCategory: "accessory" } };
    assert.equal(await setCategory("color"), "active");
  });

  it("leaves one retired because its brand no longer lists it", async () => {
    lastExclusion = { source: "backfill", after: { status: "excluded", reason: "brand_store_rejected" } };
    assert.equal(await setCategory("topper"), "excluded");
  });

  it("leaves one with no record of why it was excluded", async () => {
    assert.equal(await setCategory("topper"), "excluded");
  });
});
