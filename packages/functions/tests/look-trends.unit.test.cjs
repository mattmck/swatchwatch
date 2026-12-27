/**
 * GET /api/looks/trends (#999): which sets the counts of new arrivals make. No database: the db module
 * is replaced by a recorder. The SQL itself runs in look-trends.e2e.test.cjs.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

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
    if (text.includes("FROM app_user")) return { rows: [{ user_id: 1, external_id: "ext-1", email: null, role: "user" }] };
    calls.push({ text, params });
    return answer(text);
  },
  transaction: async (cb) => cb({ query: async () => ({ rows: [] }) }),
  getPool: () => ({}),
  closePool: async () => {},
});

require("../dist/functions/look-trends");
const { arrivalTrendSets } = require("../dist/lib/look-arrivals");
const { hexToOklab, trendLookTemplates } = require("swatchwatch-shared");

function color(hex, newCount, olderCount, brandCount = 0) {
  const { L, a, b } = hexToOklab(hex);
  const own = brandCount > 0 ? { brandL: L, brandA: a, brandB: b } : { brandL: null, brandA: null, brandB: null };
  const fresh = newCount > 0 ? { newL: L, newA: a, newB: b } : { newL: null, newA: null, newB: null };
  return { newCount, olderCount, brandCount, ...fresh, ...own };
}
const finish = (name, newCount, olderCount, brands = 0) => ({ finish: name, newCount, olderCount, brands });
const sets = (colors, finishes = []) => arrivalTrendSets(colors, finishes, "2026-12-27");

const GREEN = "#1E4D3A";
const PINK = "#F4C2C2";
const BLUE = "#1F3A93";
const RED = "#B11226";

function get(headers = { authorization: "Bearer dev:1" }) {
  const request = {
    method: "GET",
    url: "http://localhost:7071/api/looks/trends",
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    params: {},
    query: new URLSearchParams(),
  };
  return routes["look-trends"].handler(request, { log: () => {}, error: () => {}, warn: () => {} });
}

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  calls = [];
  answer = async () => ({ rows: [] });
});
afterEach(() => {
  delete process.env.AUTH_DEV_BYPASS;
});

describe("arrivalTrendSets", () => {
  it("names the colors and finishes with a larger share among the new polishes than before", () => {
    const [set, ...rest] = sets(
      [color(GREEN, 20, 50), color(PINK, 12, 40), color(BLUE, 10, 40), color(RED, 8, 900)],
      [finish("creme", 30, 800), finish("chrome", 12, 20)]
    );
    assert.deepEqual(rest, []);
    assert.equal(set.title, "Arriving now");
    assert.equal(set.source, "computed");
    assert.deepEqual(set.stops.map((s) => s.name), ["dark green", "pale pink", "dark blue"]);
    assert.deepEqual(set.finishes, ["chrome"]);
    assert.equal(set.whyNow, "Dark green, pale pink and chrome stand out among the 50 polishes new to SwatchWatch in the last 60 days.");
    assert.ok(trendLookTemplates(set).length >= 2);
  });

  it("says nothing when the new polishes are like the old ones, too few, or all there is", () => {
    const even = [color(GREEN, 25, 250), color(PINK, 25, 250), color(BLUE, 25, 250)];
    assert.deepEqual(sets(even), []);
    assert.deepEqual(sets([color(GREEN, 9, 5), color(PINK, 9, 5), color(BLUE, 9, 500)]), []);
    assert.deepEqual(sets([]), []);
    // One color cannot make a look.
    assert.deepEqual(sets([color(GREEN, 40, 10), color(PINK, 0, 500)]), []);
  });

  it("offers the main colors of what the caller's brands added", () => {
    const [set] = sets([color(GREEN, 6, 100, 6), color(PINK, 4, 100, 4), color(RED, 2, 100, 2)], [finish("creme", 12, 300, 2)]);
    assert.equal(set.id, "your-brands");
    assert.equal(set.whyNow, "The main colors of 12 new polishes from 2 brands you own, seen in the last 60 days.");
    assert.deepEqual(set.stops.map((s) => s.name), ["dark green", "pale pink", "red"]);
  });
});

describe("GET /api/looks/trends", () => {
  it("needs a signed-in user", async () => {
    assert.equal((await get({})).status, 401);
    assert.equal(calls.length, 0);
  });

  it("answers an empty list when there is nothing to say", async () => {
    const res = await get();
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { sets: [] });
  });

  it("reads shared shades only, and only the caller's inventory", async () => {
    await get();
    assert.equal(calls.length, 2);
    for (const { text, params } of calls) {
      assert.deepEqual(params, [1, 60]);
      assert.match(text, /s\.status = 'active'/);
      assert.match(text, /s\.merged_into_shade_id IS NULL/);
      assert.match(text, /ui\.user_id = \$1/);
      assert.equal(text.match(/user_inventory_item/g).length, 1);
    }
  });

  it("answers 500 without details when the database fails", async () => {
    answer = async () => {
      throw new Error("relation shade does not exist");
    };
    const res = await get();
    assert.equal(res.status, 500);
    assert.doesNotMatch(JSON.stringify(res.jsonBody), /relation/);
  });
});
