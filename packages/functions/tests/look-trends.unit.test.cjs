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
const { hexToOklab, savedLookKey, trendLookTemplates, validateSavedLookInput } = require("swatchwatch-shared");

function color(hex, newCount, olderCount, brandCount = 0, brands = 1) {
  const { L, a, b } = hexToOklab(hex);
  const own = brandCount > 0 ? { brandL: L, brandA: a, brandB: b } : { brandL: null, brandA: null, brandB: null };
  const fresh = newCount > 0 ? { newL: L, newA: a, newB: b } : { newL: null, newA: null, newB: null };
  return { newCount, olderCount, brandCount, brands, ...fresh, ...own };
}
const finish = (name, newCount, olderCount) => ({ finish: name, newCount, olderCount });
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
    // No finishes at all: the number of brands does not depend on them.
    const [set] = sets([color(GREEN, 6, 100, 6, 2), color(PINK, 4, 100, 4, 2), color(RED, 2, 100, 2, 2)]);
    assert.equal(set.id, "your-brands");
    assert.equal(set.whyNow, "The main colors of 12 new polishes from 2 brands you own, seen in the last 60 days.");
    assert.deepEqual(set.stops.map((s) => s.name), ["dark green", "pale pink", "red"]);
  });
});

describe("what a brand's news may claim", () => {
  it("does not call one bottle a main color", () => {
    const [set] = sets([color(GREEN, 6, 100, 6), color(PINK, 4, 100, 4), color(BLUE, 2, 100, 2), color(RED, 1, 100, 1)]);
    assert.deepEqual(set.stops.map((s) => s.name), ["dark green", "pale pink", "dark blue"]);
    assert.equal(set.whyNow, "The main colors of 13 new polishes from a brand you own, seen in the last 60 days.");
    // Eight colors with one bottle each have no main color.
    const single = ["#1E4D3A", "#F4C2C2", "#1F3A93", "#B11226", "#F5C518", "#7B3FA0", "#F28500", "#141414"].map((hex) => color(hex, 1, 100, 1));
    assert.deepEqual(sets(single), []);
  });
});

describe("a computed set and the looks saved from it", () => {
  const setOf = (hexes) => sets(hexes.map((hex, i) => color(hex, 14 - i, 40)).concat(color("#808080", 0, 900)))[0];
  /** The keys of its looks saved with nothing to fill them: only the template tells them apart. */
  const keys = (set) => trendLookTemplates(set).map((t) => savedLookKey(t.id, t.steps.map(() => ({}))));

  it("keeps its id for links, while each palette gives its looks other saved keys", () => {
    const first = setOf([GREEN, PINK, BLUE]);
    const second = setOf([RED, PINK, BLUE]);
    assert.equal(first.id, "arriving-now");
    assert.equal(second.id, first.id);
    assert.match(keys(first)[0], /^arriving-now-[0-9a-f]{8}-french:-,-,-$/);
    assert.ok(keys(first).every((key) => !keys(second).includes(key)));
    assert.deepEqual(keys(setOf([GREEN, PINK, BLUE])), keys(first), "the same palette keeps its keys");
  });

  it("makes template ids a saved look accepts", () => {
    const all = [
      ...sets([color(GREEN, 14, 40), color(PINK, 13, 40), color(BLUE, 12, 40), color("#808080", 0, 900)]),
      ...sets([color(GREEN, 6, 100, 6), color(PINK, 4, 100, 4), color(RED, 2, 100, 2)]),
    ];
    assert.equal(all.length, 2);
    for (const template of all.flatMap(trendLookTemplates)) {
      const steps = template.steps.map((s) => ({ role: s.role, label: s.label, hex: s.hex, source: "template" }));
      const look = { id: savedLookKey(template.id, steps), templateId: template.id, name: template.name, steps };
      const vibe = { occasion: "everyday", mood: "bold", finish: null, ownedOnly: false };
      assert.ok(validateSavedLookInput({ ...look, vibe }).ok, template.id);
    }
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
