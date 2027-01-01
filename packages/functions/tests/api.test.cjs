const { describe, it, before, after } = require("node:test");
const assert = require("node:assert/strict");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const TEST_BRAND = "__TEST__";
const AUTH_HEADERS = { Authorization: "Bearer dev:1" };

/** IDs of polishes created during tests, for cleanup. */
const createdIds = [];

/**
 * Helper: POST JSON to an endpoint.
 */
async function postJson(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

/**
 * Helper: PUT JSON to an endpoint.
 */
async function putJson(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// ---------------------------------------------------------------------------
// Catalog search — fuzzy matching via pg_trgm (public, no auth needed)
// ---------------------------------------------------------------------------

describe("GET /api/catalog/search", () => {
  it("returns exact brand matches with similarity 1.0", async () => {
    const res = await fetch(`${BASE}/catalog/search?q=OPI`);
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.ok(Array.isArray(data.results), "results is an array");
    assert.ok(data.results.length > 0, "at least one result for OPI");
    assert.equal(data.query, "OPI");
    assert.equal(typeof data.total, "number");

    // Every result should be OPI brand with similarity 1
    for (const r of data.results) {
      assert.equal(r.brand, "OPI");
      assert.equal(r.similarity, 1);
      assert.ok(r.shadeId, "has shadeId");
      assert.ok(r.name, "has name");
    }
  });

  it("returns fuzzy matches for misspelled queries", async () => {
    const res = await fetch(`${BASE}/catalog/search?q=ballt+sliprs`);
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.ok(data.results.length > 0, "fuzzy search returned results");

    const match = data.results.find((r) => r.name === "Ballet Slippers");
    assert.ok(match, 'found "Ballet Slippers" via fuzzy match');
    assert.ok(match.similarity > 0, "similarity is positive");
    assert.ok(match.similarity < 1, "similarity is less than 1 (fuzzy, not exact)");
  });

  it("returns 400 when q parameter is missing", async () => {
    const res = await fetch(`${BASE}/catalog/search`);
    assert.equal(res.status, 400);

    const data = await res.json();
    assert.ok(data.error, "error message present");
  });
});

describe("GET /api/catalog/stats", () => {
  it("answers anyone with totals and different colors, and names nothing", async () => {
    const res = await fetch(`${BASE}/catalog/stats`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.deepEqual(Object.keys(data).sort(), ["brands", "colors", "shades"]);
    assert.ok(data.brands > 0 && data.shades > 0);
    assert.ok(data.colors.length > 0 && data.colors.length <= 150);
    for (const color of data.colors) {
      assert.deepEqual(Object.keys(color).sort(), ["finishes", "hex"]);
      assert.match(color.hex, /^#[0-9A-F]{6}$/);
      assert.ok(Array.isArray(color.finishes));
    }
    assert.equal(new Set(data.colors.map((color) => color.hex)).size, data.colors.length);
  });
});

// ---------------------------------------------------------------------------
// Polishes CRUD — pagination and quantity controls
// ---------------------------------------------------------------------------

describe("Polishes API — pagination and quantity controls", () => {
  /** Clean up any __TEST__ polishes left from prior runs + this run. */
  async function cleanupTestPolishes() {
    const res = await fetch(`${BASE}/polishes?search=${TEST_BRAND}&pageSize=100`, {
      headers: AUTH_HEADERS,
    });
    if (!res.ok) return;
    const data = await res.json();
    for (const p of data.polishes) {
      if (p.brand === TEST_BRAND) {
        await fetch(`${BASE}/polishes/${p.id}`, {
          method: "DELETE",
          headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
          body: JSON.stringify({ confirmed: true }),
        });
      }
    }
  }

  before(async () => {
    await cleanupTestPolishes();
  });

  after(async () => {
    // Delete everything we created
    for (const id of createdIds) {
      await fetch(`${BASE}/polishes/${id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
        body: JSON.stringify({ confirmed: true }),
      });
    }
    // Belt-and-suspenders: also clean up by brand search
    await cleanupTestPolishes();
  });

  it("returns 401 without auth header", async () => {
    const res = await fetch(`${BASE}/polishes`);
    assert.equal(res.status, 401);
  });

  it("GET /api/polishes returns correct list shape", async () => {
    const res = await fetch(`${BASE}/polishes`, { headers: AUTH_HEADERS });
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.ok(Array.isArray(data.polishes), "polishes is an array");
    assert.equal(typeof data.total, "number");
    assert.equal(typeof data.page, "number");
    assert.equal(typeof data.pageSize, "number");
  });

  it("POST /api/polishes creates a polish and returns it", async () => {
    const { status, body } = await postJson("/polishes", {
      brand: TEST_BRAND,
      name: "Test Shade Alpha",
      color: "Red",
      colorHex: "#FF0000",
      finish: "creme",
      quantity: 2,
      rating: 4,
    });

    assert.equal(status, 201);
    assert.ok(body.id, "created polish has an id");
    assert.equal(body.brand, TEST_BRAND);
    assert.equal(body.quantity, 2);
    assert.equal(body.rating, 4);

    createdIds.push(body.id);
  });

  it("PUT /api/polishes/:id updates quantity (simulates +/- controls)", async () => {
    // Create a polish to update
    const { body: created } = await postJson("/polishes", {
      brand: TEST_BRAND,
      name: "Test Shade Quantity",
      color: "Blue",
      colorHex: "#0000FF",
      finish: "shimmer",
      quantity: 1,
    });
    createdIds.push(created.id);

    // Increment quantity (+ button)
    const { status: s1, body: after1 } = await putJson(
      `/polishes/${created.id}`,
      { quantity: 2 }
    );
    assert.equal(s1, 200);
    assert.equal(after1.quantity, 2, "quantity incremented to 2");

    // Decrement quantity (- button)
    const { status: s2, body: after2 } = await putJson(
      `/polishes/${created.id}`,
      { quantity: 1 }
    );
    assert.equal(s2, 200);
    assert.equal(after2.quantity, 1, "quantity decremented back to 1");
  });

  it("PUT /api/polishes/:id clears notes, size and tags sent as null, and keeps those left out (#924)", async () => {
    const { body: created } = await postJson("/polishes", {
      brand: TEST_BRAND,
      name: "Test Shade Clear Fields",
      color: "Red",
      quantity: 1,
      notes: "Three coats",
      size: "15ml",
      tags: ["favorite"],
    });
    createdIds.push(created.id);

    const { body: kept } = await putJson(`/polishes/${created.id}`, { quantity: 2, tags: [] });
    assert.deepEqual([kept.notes, kept.size, kept.tags], ["Three coats", "15ml", ["favorite"]]);

    const { status, body: cleared } = await putJson(`/polishes/${created.id}`, { notes: null, size: null, tags: null });
    assert.equal(status, 200);
    assert.deepEqual([cleared.notes, cleared.size, cleared.tags, cleared.quantity], [null, null, null, 2]);
  });

  it("PUT /api/polishes/:id never brings a deleted polish back with a note, only with a status or bottles", async () => {
    const own = { brand: TEST_BRAND, name: `Deleted ${Date.now()}` };
    const { body: created } = await postJson("/polishes", { ...own, quantity: 2 });
    createdIds.push(created.id);
    const inCollection = async () => (await (await fetch(`${BASE}/polishes/${created.id}`, { headers: AUTH_HEADERS })).json()).status ?? null;
    const gone = await fetch(`${BASE}/polishes/${created.id}`, { method: "DELETE", headers: AUTH_HEADERS });
    assert.equal(gone.status, 200);
    for (const edit of [{ notes: "Typed on another device" }, { rating: 4 }, { ...own, notes: "x" }, {}]) {
      const { status, body } = await putJson(`/polishes/${created.id}`, edit);
      assert.equal(status, 404, JSON.stringify(edit));
      assert.match(body.error, /no longer in your collection/);
    }
    assert.equal(await inCollection(), null);
    const added = await putJson(`/polishes/${created.id}`, { status: "owned", quantity: 1 });
    assert.equal(added.status, 200);
    assert.equal(await inCollection(), "owned");
  });

  it("PUT /api/polishes/:id saves and clears the collection name of the user's own polish", async () => {
    const own = { brand: TEST_BRAND, name: `Collection ${Date.now()}` };
    const created = await postJson("/polishes", { ...own, collection: "Spring 2026" });
    createdIds.push(created.body.id);
    const renamed = await putJson(`/polishes/${created.body.id}`, { ...own, collection: "Fall 2026" });
    assert.equal(renamed.body.collection, "Fall 2026");
    const untouched = await putJson(`/polishes/${created.body.id}`, { quantity: 2 });
    assert.equal(untouched.body.collection, "Fall 2026", "left out, it stays");
    const cleared = await putJson(`/polishes/${created.body.id}`, { ...own, collection: "" });
    assert.equal(cleared.body.collection, "");
  });

  it("POST /api/polishes for a polish already owned adds a bottle and keeps its notes", async () => {
    const name = `Twice ${Date.now()}`;
    const first = await postJson("/polishes", { brand: TEST_BRAND, name, quantity: 2, notes: "Three coats" });
    createdIds.push(first.body.id);
    const second = await postJson("/polishes", { brand: TEST_BRAND, name, quantity: 1, notes: "Typed again", status: "owned" });
    assert.equal(second.body.id, first.body.id);
    assert.equal(second.body.quantity, 3);
    assert.equal(second.body.notes, "Three coats");
    const wished = await postJson("/polishes", { brand: TEST_BRAND, name, quantity: 1, status: "wishlist" });
    assert.equal(wished.body.status, "owned");
    assert.equal(wished.body.quantity, 3);
  });

  it("GET /api/polishes?tone= answers 400 for a tone that does not exist", async () => {
    const res = await fetch(`${BASE}/polishes?tone=chilly`, { headers: AUTH_HEADERS });
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /warm, cool, neutral/);
  });

  it("the Gap Map: a square's list, its count and the caller's own polishes agree", async () => {
    const get = async (path) => {
      const res = await fetch(`${BASE}${path}`, { headers: AUTH_HEADERS });
      return { status: res.status, body: await res.json() };
    };
    // No other suite puts a polish on this square: they run at the same time on this database.
    const square = "greens:medium-light";
    const counts = async () => (await get("/catalog/gap-squares")).body.squares[square];
    const toAdd = () => get(`/polishes?gap=${square}&availability=not-owned&category=color&nearHex=6AB06A&pageSize=5`);

    const before = await counts();
    // #5FB35F is a medium light green. A wished-for polish can still be added; an owned one cannot.
    const { body: created } = await postJson("/polishes", {
      brand: TEST_BRAND, name: `Gap Shade ${Date.now()}`, vendorHex: "#5FB35F", status: "wishlist",
    });
    createdIds.push(created.id);
    assert.deepEqual(await counts(), { available: before.available + 1, measured: before.measured + 1 });
    const wished = await toAdd();
    assert.equal(wished.status, 200);
    assert.equal(wished.body.total, before.available + 1);
    assert.ok(wished.body.polishes.some((p) => p.id === created.id));

    await putJson(`/polishes/${created.id}`, { status: "owned", quantity: 1 });
    assert.deepEqual(await counts(), before);
    const owned = await toAdd();
    assert.equal(owned.body.total, before.available);
    assert.ok(!owned.body.polishes.some((p) => p.id === created.id));

    assert.equal((await get("/polishes?gap=greens:pale")).status, 400);
    assert.equal((await fetch(`${BASE}/catalog/gap-squares`)).status, 401);
  });

  it("GET /api/catalog/nearest-colors names the nearest polish of every color, crowded out of a nearHex page or not", async () => {
    // Four polishes on one color and one on another: a page of four for both colors has only the first.
    const get = async (path) => {
      const res = await fetch(`${BASE}${path}`, { headers: AUTH_HEADERS });
      return { status: res.status, body: await res.json() };
    };
    const run = Date.now();
    const crowd = "#B0129B";
    const lone = "#0A7A40";
    const ids = [];
    for (const [i, vendorHex] of [crowd, crowd, crowd, crowd, "#0B7B42"].entries()) {
      const { status, body } = await postJson("/polishes", {
        brand: TEST_BRAND, name: `Nearest ${i} ${run}`, vendorHex, status: "wishlist",
      });
      assert.equal(status, 201);
      createdIds.push(body.id);
      ids.push(body.id);
    }
    const page = await get(`/polishes?nearHex=${crowd.slice(1)},${lone.slice(1)}&category=color&pageSize=4`);
    assert.ok(!page.body.polishes.some((p) => p.id === ids[4]), "the page is full of the other color");

    const { status, body } = await get(`/catalog/nearest-colors?hex=${crowd.slice(1)},${lone.slice(1)}`);
    assert.equal(status, 200);
    const [loneAnswer, crowdAnswer] = body.colors;
    assert.equal(loneAnswer.hex, lone);
    assert.ok(crowdAnswer.nearest.distance < 1e-9);
    assert.ok(loneAnswer.nearest.distance < 0.01, `${loneAnswer.nearest.name} at ${loneAnswer.nearest.distance}`);

    const ours = `brand=${encodeURIComponent(TEST_BRAND)}`;
    const filtered = await get(`/catalog/nearest-colors?hex=${lone.slice(1)}&${ours}`);
    const { nearest } = filtered.body.colors[0];
    assert.equal(nearest.brand, TEST_BRAND);
    // Both routes measure the same polish alike.
    const listed = await get(`/polishes?nearHex=${lone.slice(1)}&${ours}&category=color&pageSize=250`);
    assert.equal(listed.body.polishes.find((p) => p.id === nearest.shadeId).colorDistance, nearest.distance);
    const none = await get(`/catalog/nearest-colors?hex=${lone.slice(1)}&brand=no-such-brand`);
    assert.deepEqual(none.body.colors, [{ hex: lone, nearest: null }]);
    assert.equal((await get("/catalog/nearest-colors?hex=green")).status, 400);
    assert.equal((await fetch(`${BASE}/catalog/nearest-colors?hex=0A7A40`)).status, 401);
  });

  it("GET /api/polishes paginates when items exceed page size", async () => {
    // Seed enough polishes to guarantee pagination with pageSize=5
    const PAGE_SIZE = 5;
    for (let i = 0; i < PAGE_SIZE + 2; i++) {
      const { body } = await postJson("/polishes", {
        brand: TEST_BRAND,
        name: `Pagination Shade ${i}`,
        color: "Green",
        colorHex: "#00FF00",
        finish: "glitter",
        quantity: 1,
      });
      createdIds.push(body.id);
    }

    // Request page 1 with small page size
    const res = await fetch(
      `${BASE}/polishes?search=${TEST_BRAND}&pageSize=${PAGE_SIZE}&page=1`,
      { headers: AUTH_HEADERS }
    );
    assert.equal(res.status, 200);

    const data = await res.json();
    assert.ok(
      data.total >= PAGE_SIZE + 2,
      `total (${data.total}) should be >= ${PAGE_SIZE + 2}`
    );
    assert.ok(
      data.polishes.length <= PAGE_SIZE,
      `page 1 returns at most ${PAGE_SIZE} items (got ${data.polishes.length})`
    );

    // Request page 2 — should have the overflow
    const res2 = await fetch(
      `${BASE}/polishes?search=${TEST_BRAND}&pageSize=${PAGE_SIZE}&page=2`,
      { headers: AUTH_HEADERS }
    );
    const data2 = await res2.json();
    assert.ok(data2.polishes.length > 0, "page 2 has items");
    assert.equal(data2.page, 2);
  });

  it("DELETE /api/polishes/:id removes a polish", async () => {
    const { body: created } = await postJson("/polishes", {
      brand: TEST_BRAND,
      name: "Test Shade Delete Me",
      color: "Black",
      colorHex: "#000000",
      finish: "matte",
      quantity: 1,
    });

    const delRes = await fetch(`${BASE}/polishes/${created.id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({ confirmed: true }),
    });
    assert.equal(delRes.status, 200);

    // Verify it's gone from the collection. GET /polishes/:id is a catalog view,
    // so the shade itself may still resolve — but with no inventory row.
    const getRes = await fetch(`${BASE}/polishes/${created.id}`, {
      headers: AUTH_HEADERS,
    });
    assert.ok([200, 404].includes(getRes.status), `unexpected status ${getRes.status}`);
    if (getRes.status === 200) {
      const after = await getRes.json();
      assert.equal(after.inventoryItemId ?? null, null, "inventory row removed");
    }
  });
});
