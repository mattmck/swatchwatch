/**
 * End-to-end access-control test (issue #53): a user cannot access or modify
 * another user's inventory, capture sessions, or media.
 *
 * Runs against a live local Functions host (default http://localhost:7071/api)
 * started with AUTH_DEV_BYPASS=true and the dev seed data (migrations 003/009):
 *   - user 1 (`Bearer dev:1`) — regular user, the data OWNER
 *   - user 2 (`Bearer dev:2`) — the ATTACKER (seeded as an admin, which also proves the
 *     user-scoped routes do not grant admins access to other users' inventory)
 *
 * The whole suite is skipped (not failed) when the host is unreachable or not in
 * dev-bypass mode, so it is safe to include in any test run; with E2E_REQUIRE_HOST=true (CI's
 * "API E2E" job) it fails instead.
 *
 * Needs the host's Postgres too (named in PGDATABASE or DATABASE_URL), to create the one
 * catalog shade the attacker does not hold.
 *
 * Override with env vars: E2E_API_BASE, E2E_OWNER_TOKEN, E2E_ATTACKER_TOKEN, and E2E_OWNER_ID
 * (the owner's numeric app_user id; required for the userId-spoofing cases when E2E_OWNER_TOKEN is
 * not a `dev:<id>` token — without it those cases are skipped rather than spoofing a guessed id).
 * E2E_PRIVATE_IMAGE_URL: a server-minted owner-scoped (`v3`) /api/images/ URL for the owner's
 * private media (#227); the owner-scoped image case is skipped when unset (the dev seed has no
 * private media yet).
 *
 * Run: npm run test:e2e --workspace=swatchwatch-functions
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const OWNER = { Authorization: `Bearer ${process.env.E2E_OWNER_TOKEN || "dev:1"}` };
const ATTACKER = { Authorization: `Bearer ${process.env.E2E_ATTACKER_TOKEN || "dev:2"}` };

/**
 * Asserts that no absolute URL in `value` (serialized as JSON) points at Azure Blob Storage,
 * comparing each parsed hostname exactly / by strict `.blob.core.windows.net` suffix rather
 * than by substring (CodeQL js/incomplete-url-substring-sanitization).
 */
function assertNoBlobStorageUrls(value, message = "raw blob URL leaked") {
  const serialized = JSON.stringify(value);
  const hostnames = (serialized.match(/https?:\/\/[^\s"'<>\\]+/g) || []).map((u) => new URL(u).hostname);
  assert.ok(hostnames.length > 0, `expected at least one URL in: ${serialized}`);
  const blobHosts = hostnames.filter((h) => h === "blob.core.windows.net" || h.endsWith(".blob.core.windows.net"));
  assert.deepEqual(blobHosts, [], `${message}: ${serialized}`);
}

/**
 * Owner's numeric app_user id — the value an attacker tries to spoof in bodies/query params.
 * Taken from E2E_OWNER_ID, else parsed from a `dev:<id>` token; null for other tokens (e.g. B2C
 * JWTs), in which case the id-dependent spoofing cases are skipped instead of testing a guess.
 */
function resolveOwnerId() {
  const explicit = process.env.E2E_OWNER_ID?.trim();
  if (explicit) {
    const id = Number(explicit);
    if (!Number.isInteger(id) || id <= 0) throw new Error(`E2E_OWNER_ID must be a positive integer, got "${explicit}"`);
    return id;
  }
  const match = (process.env.E2E_OWNER_TOKEN || "dev:1").match(/^dev:(\d+)$/);
  return match ? Number(match[1]) : null;
}
const OWNER_ID = resolveOwnerId();
const SKIP_OWNER_ID_SPOOF =
  OWNER_ID === null ? "set E2E_OWNER_ID to the owner's app_user id to run userId-spoofing cases" : false;

const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Distinct from api.test.cjs's "__TEST__" brand so parallel cleanups never collide.
const TEST_BRAND = "__TEST__ACL__";
const SHADE_NAME = `ACL Shade ${RUN_ID}`;
const OWNER_NOTES = `owner-private-notes-${RUN_ID}`;
const OWNER_TAG = `acl-secret-${RUN_ID}`;

// 1x1 transparent PNG
const TINY_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

async function api(path, { method = "GET", headers = {}, body, timeoutMs = 15000 } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, body: json, text };
}

function assertRejected(res, label) {
  assert.ok(
    res.status === 403 || res.status === 404,
    `${label}: expected 403/404, got ${res.status} ${res.text.slice(0, 200)}`
  );
}

function assertNoOwnerData(payload, label) {
  const serialized = JSON.stringify(payload ?? null);
  assert.ok(!serialized.includes(OWNER_NOTES), `${label}: leaked owner's notes`);
  assert.ok(!serialized.includes(OWNER_TAG), `${label}: leaked owner's tags`);
}

/**
 * A forged/tampered image id must be refused *before* storage is consulted: any 4xx except
 * 404 (a 404 means the id was accepted and the blob lookup simply missed).
 */
function assertImageIdRejected(res, label) {
  assert.ok(
    res.status >= 400 && res.status < 500 && res.status !== 404,
    `${label} → ${res.status} ${res.text.slice(0, 120)} (expected 400/401/403: rejected before blob lookup)`
  );
}

function b64url(input) {
  return Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * Owner-scoped `v3.<payload>.<exp>.<uid base36>.<MAC>` envelope with a random owner and a MAC from
 * the attacker's own key (same message layout the server signs).
 */
function forgeV3Id(storageUrl, expBase36 = Math.floor(Date.now() / 1000 + 3600).toString(36)) {
  const ownerUserId = crypto.randomInt(1, 1_000_000);
  const expiresAt = Number.parseInt(expBase36, 36);
  const mac = crypto
    .createHmac("sha256", "attacker-key")
    .update(`swatchwatch:image-proxy:v3:${expiresAt}:${ownerUserId}:${storageUrl}`)
    .digest();
  return `v3.${b64url(storageUrl)}.${expBase36}.${ownerUserId.toString(36)}.${b64url(mac)}`;
}

function fromB64url(input) {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized + "=".repeat((4 - (normalized.length % 4)) % 4), "base64").toString("utf8");
}

/** Probe the host; returns a skip reason, or null when the suite can run. */
async function probeHost() {
  let ownerProbe;
  try {
    ownerProbe = await api("/polishes?pageSize=1", { headers: OWNER, timeoutMs: 3000 });
  } catch (error) {
    return (
      `Functions host not reachable at ${BASE} (${error.cause?.code || error.name}). ` +
      "Start it with `npm run dev:infra && npm run dev:functions` (AUTH_DEV_BYPASS=true) to run this suite."
    );
  }
  if (ownerProbe.status === 401) {
    return `Host at ${BASE} rejected the owner dev token — enable AUTH_DEV_BYPASS=true and run migrations (seed users 1 and 2).`;
  }
  if (ownerProbe.status !== 200) {
    return `Host at ${BASE} is not healthy (GET /polishes → ${ownerProbe.status}).`;
  }
  const attackerProbe = await api("/polishes?pageSize=1", { headers: ATTACKER, timeoutMs: 3000 });
  if (attackerProbe.status !== 200) {
    return `Attacker dev user is not available (GET /polishes → ${attackerProbe.status}); run migrations to seed user 2.`;
  }
  return null;
}

async function deleteTestPolishes(headers) {
  const res = await api(`/polishes?search=${encodeURIComponent(TEST_BRAND)}&scope=collection&pageSize=250`, {
    headers,
  }).catch(() => null);
  if (!res || res.status !== 200 || !Array.isArray(res.body?.polishes)) return;
  for (const p of res.body.polishes) {
    if (p.brand === TEST_BRAND) {
      await api(`/polishes/${p.id}`, { method: "DELETE", headers, body: { confirmed: true } }).catch(() => {});
    }
  }
}

test("access control e2e: users cannot access or modify each other's data", async (t) => {
  const skipReason = await probeHost();
  if (skipReason) {
    // CI's "API E2E" job starts the host itself: a skip there would hide a broken setup.
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but ${skipReason}`);
    t.skip(skipReason);
    return;
  }

  let shadeId = null;
  let captureId = null;
  // An active catalog shade made for this run, which the attacker does not hold.
  let unheldShadeId = null;
  const { Client } = require("pg");
  const db = new Client(pgConfig());

  t.after(async () => {
    if (unheldShadeId) {
      await deleteTestShades(db, [unheldShadeId]).catch((error) => t.diagnostic(`cleanup failed: ${error.message}`));
    }
    await db.end().catch(() => {});
    if (shadeId) {
      await api(`/polishes/${shadeId}`, { method: "DELETE", headers: OWNER, body: { confirmed: true } }).catch(() => {});
      // The attacker's PUT may have created an inventory row of its own for the shade.
      await api(`/polishes/${shadeId}`, { method: "DELETE", headers: ATTACKER, body: { confirmed: true } }).catch(() => {});
    }
    await deleteTestPolishes(OWNER);
    await deleteTestPolishes(ATTACKER);
    // Note: there is no API to delete capture sessions; the owner's test session is left
    // in place (status unchanged) and is harmless dev data.
  });

  async function ownerView() {
    const res = await api(`/polishes/${shadeId}`, { headers: OWNER });
    assert.equal(res.status, 200, `owner GET detail → ${res.status}`);
    return res.body;
  }

  function assertOwnerRowUnchanged(view, label) {
    assert.ok(view.inventoryItemId, `${label}: owner's inventory row must still exist`);
    assert.equal(view.quantity, 3, `${label}: owner's quantity changed`);
    assert.equal(view.notes, OWNER_NOTES, `${label}: owner's notes changed`);
    assert.equal(view.rating, 4, `${label}: owner's rating changed`);
  }

  // ── Setup ────────────────────────────────────────────────────────────────
  await t.test("setup: owner creates a polish in their inventory", async () => {
    await deleteTestPolishes(OWNER);
    const res = await api("/polishes", {
      method: "POST",
      headers: OWNER,
      body: {
        brand: TEST_BRAND,
        name: SHADE_NAME,
        finish: "creme",
        quantity: 3,
        rating: 4,
        notes: OWNER_NOTES,
        tags: [OWNER_TAG],
      },
    });
    assert.equal(res.status, 201, `create → ${res.status} ${res.text}`);
    shadeId = res.body.id;
    assert.ok(shadeId, "created polish has an id");
    assertOwnerRowUnchanged(await ownerView(), "after create");
  });

  if (!shadeId) return;

  // ── Authentication ──────────────────────────────────────────────────────
  await t.test("each user reads and renames only their own account (#701)", async () => {
    const owner = await api("/account", { headers: OWNER });
    const attacker = await api("/account", { headers: ATTACKER });
    assert.equal(owner.status, 200, owner.text);
    assert.equal(attacker.status, 200, attacker.text);
    assert.notEqual(owner.body.userId, attacker.body.userId);

    const renamed = await api("/account", {
      method: "PATCH",
      headers: ATTACKER,
      body: { displayName: `ACL Attacker ${RUN_ID.slice(-6)}`, userId: owner.body.userId },
    });
    assert.equal(renamed.status, 200, renamed.text);
    assert.equal(renamed.body.userId, attacker.body.userId);

    const after = await api("/account", { headers: OWNER });
    assert.equal(after.body.displayName, owner.body.displayName, "the owner's name is untouched");

    const refused = await api("/account", { method: "PATCH", headers: ATTACKER, body: { displayName: "unknown" } });
    assert.equal(refused.status, 400, refused.text);
  });

  await t.test("unauthenticated requests are rejected with 401", async () => {
    for (const [method, path] of [
      ["GET", "/polishes"],
      ["GET", `/polishes/${shadeId}`],
      ["PUT", `/polishes/${shadeId}`],
      ["DELETE", `/polishes/${shadeId}`],
      ["GET", `/polishes/${shadeId}/dupes`],
      ["POST", "/polishes/dupes"],
      ["POST", "/capture/start"],
      ["GET", "/polishes/export?format=csv"],
      ["GET", "/polishes/export?format=json"],
      ["GET", "/polishes/ids"],
    ]) {
      const res = await api(path, { method, body: method === "GET" || method === "DELETE" ? undefined : {} });
      assert.equal(res.status, 401, `${method} ${path} without auth → ${res.status}`);
    }
    assertOwnerRowUnchanged(await ownerView(), "after unauthenticated attempts");
  });

  // ── Inventory reads ─────────────────────────────────────────────────────
  await t.test("attacker GET detail does not expose the owner's inventory", async () => {
    // Shades are a shared catalog, so the shade itself may be returned (200) — but never the
    // owner's private inventory overlay (quantity, notes, rating, tags, inventoryItemId).
    const res = await api(`/polishes/${shadeId}`, { headers: ATTACKER });
    assert.ok([200, 403, 404].includes(res.status), `unexpected status ${res.status}`);
    assertNoOwnerData(res.body, "attacker detail");
    if (res.status === 200) {
      assert.ok(res.body.inventoryItemId == null, "attacker sees no inventoryItemId");
      assert.ok(res.body.quantity == null, "attacker sees no quantity");
      assert.ok(res.body.notes == null, "attacker sees no notes");
      assert.ok(res.body.rating == null, "attacker sees no rating");
      assert.ok(res.body.status == null, "attacker sees no inventory status");
      assert.ok(res.body.purchasePrice == null && res.body.triedAt == null, "attacker sees no purchase/tried data");
      assert.equal(res.body.isUntried, false, "catalog-only row is never untried");
    }
  });

  await t.test("attacker GET list does not include the owner's inventory", async () => {
    const collection = await api(
      `/polishes?search=${encodeURIComponent(SHADE_NAME)}&scope=collection&pageSize=250`,
      { headers: ATTACKER }
    );
    assert.equal(collection.status, 200);
    assert.ok(
      !collection.body.polishes.some((p) => p.id === shadeId),
      "owner's polish must not appear in the attacker's collection"
    );
    assertNoOwnerData(collection.body, "attacker collection list");

    const all = await api(`/polishes?search=${encodeURIComponent(SHADE_NAME)}&pageSize=250`, {
      headers: ATTACKER,
    });
    assert.equal(all.status, 200);
    assertNoOwnerData(all.body, "attacker catalog list");
    for (const p of all.body.polishes.filter((x) => x.id === shadeId)) {
      assert.ok(p.inventoryItemId == null && p.quantity == null, "catalog row carries no owner inventory");
      assert.ok(p.status == null && p.purchasePrice == null, "catalog row carries no owner status/price");
    }

    const ownerCollection = await api(
      `/polishes?search=${encodeURIComponent(SHADE_NAME)}&scope=collection&pageSize=250`,
      { headers: OWNER }
    );
    assert.ok(
      ownerCollection.body.polishes.some((p) => p.id === shadeId),
      "positive control: owner sees their polish in their collection"
    );
  });

  await t.test("attacker dupe lookups never return the owner's inventory (#265)", async () => {
    const single = await api(`/polishes/${shadeId}/dupes?limit=20`, { headers: ATTACKER });
    assert.ok([200, 404].includes(single.status), `attacker dupes → ${single.status}`);
    assertNoOwnerData(single.body, "attacker dupes");
    if (single.status === 200) {
      assert.ok(!single.body.dupes.some((d) => d.shadeId === shadeId), "the target is never its own dupe");
    }

    const batch = await api("/polishes/dupes", { method: "POST", headers: ATTACKER, body: { shadeIds: [shadeId] } });
    assert.equal(batch.status, 200, `attacker batch dupes → ${batch.status}`);
    assertNoOwnerData(batch.body, "attacker batch dupes");
    for (const hint of Object.values(batch.body.results)) {
      assert.ok(!hint.best || hint.best.shadeId !== shadeId, "owner's shade is not the attacker's dupe");
    }
  });

  await t.test("the Gap Map never counts or lists another user's private polish (#993)", async () => {
    // No other suite puts a polish on this square: they run at the same time on this database.
    const square = "purples-violets:medium-light";
    const count = async (headers) => {
      const res = await api("/catalog/gap-squares", { headers });
      assert.equal(res.status, 200, res.text);
      return res.body.squares[square];
    };
    const list = async (headers) => {
      const ids = [];
      for (let page = 1; ; page++) {
        const res = await api(`/polishes?gap=${square}&availability=not-owned&pageSize=250&page=${page}`, { headers });
        assert.equal(res.status, 200, res.text);
        ids.push(...res.body.polishes.map((p) => p.id));
        if (ids.length >= res.body.total || res.body.polishes.length === 0) return ids;
      }
    };

    const before = { owner: await count(OWNER), attacker: await count(ATTACKER) };
    const created = await api("/polishes", {
      method: "POST",
      headers: OWNER,
      body: { brand: TEST_BRAND, name: `ACL Gap ${RUN_ID}`, vendorHex: "#AB90CC", status: "wishlist" },
    });
    assert.equal(created.status, 201, created.text);

    assert.deepEqual(await count(ATTACKER), before.attacker, "the attacker's count does not move");
    assert.ok(!(await list(ATTACKER)).includes(created.body.id), "the attacker's list does not have it");
    const { available, measured } = before.owner;
    assert.deepEqual(await count(OWNER), { available: available + 1, measured: measured + 1 }, "positive control: the owner's count does");
    assert.ok((await list(OWNER)).includes(created.body.id), "positive control: the owner's list does");
  });

  await t.test("a color search never lists or names another user's private polish (#1040)", async () => {
    // A green of its own: the shades of earlier runs stay with their owner.
    const hex = `5${crypto.randomInt(16).toString(16)}7F${crypto.randomInt(0x40).toString(16).padStart(2, "0")}`.toUpperCase();
    const created = await api("/polishes", {
      method: "POST",
      headers: OWNER,
      body: { brand: TEST_BRAND, name: `ACL Nearest ${RUN_ID}`, vendorHex: `#${hex}`, status: "wishlist" },
    });
    assert.equal(created.status, 201, created.text);
    // The exact color, alone and among others: nothing can be nearer than the private polish.
    const seen = async (headers) => {
      const list = await api(`/polishes?nearHex=${hex},C4113C&category=color&pageSize=250`, { headers });
      const nearest = await api(`/catalog/nearest-colors?hex=${hex},C4113C`, { headers });
      assert.equal(list.status, 200, list.text);
      assert.equal(nearest.status, 200, nearest.text);
      assert.deepEqual(nearest.body.colors.map((color) => color.hex), [`#${hex}`, "#C4113C"]);
      return {
        listed: list.body.polishes.some((p) => p.id === created.body.id),
        named: nearest.text.includes(RUN_ID),
        shadeId: nearest.body.colors[0].nearest?.shadeId,
      };
    };
    const attacker = await seen(ATTACKER);
    assert.deepEqual([attacker.listed, attacker.named], [false, false], "not for the attacker, an admin");
    assert.notEqual(attacker.shadeId, created.body.id);
    assert.deepEqual(await seen(OWNER), { listed: true, named: true, shadeId: created.body.id }, "positive control: the owner's");

    // Owned, it is no longer one to buy, for the owner either.
    const owned = await api(`/polishes/${created.body.id}`, { method: "PUT", headers: OWNER, body: { status: "owned", quantity: 1 } });
    assert.equal(owned.status, 200, owned.text);
    assert.notEqual((await seen(OWNER)).shadeId, created.body.id);
  });

  // ── Collection export (#264) ───────────────────────────────────────────
  await t.test("owner export contains the owner's row; attacker export never does", async () => {
    const ownerCsv = await api("/polishes/export?format=csv", { headers: OWNER });
    assert.equal(ownerCsv.status, 200, `owner CSV export → ${ownerCsv.status}`);
    assert.ok(ownerCsv.text.includes(SHADE_NAME), "owner CSV export includes the owner's polish");
    assert.ok(ownerCsv.text.includes(OWNER_NOTES), "owner CSV export includes the owner's notes");

    for (const format of ["csv", "json"]) {
      const res = await api(`/polishes/export?format=${format}`, { headers: ATTACKER });
      assert.equal(res.status, 200, `attacker ${format} export → ${res.status}`);
      assert.ok(!res.text.includes(OWNER_NOTES), `attacker ${format} export leaked the owner's notes`);
      assert.ok(!res.text.includes(OWNER_TAG), `attacker ${format} export leaked the owner's tag`);
      assert.ok(!res.text.includes(SHADE_NAME), `attacker ${format} export includes the owner's row`);
    }
  });

  await t.test("attacker search by the owner's private notes text does not match", async () => {
    // List search also matches ui.notes / ui.tags — those must only be the caller's own.
    for (const term of [OWNER_NOTES, OWNER_TAG]) {
      const res = await api(`/polishes?search=${encodeURIComponent(term)}&pageSize=250`, { headers: ATTACKER });
      assert.equal(res.status, 200, `attacker search "${term}" → ${res.status}`);
      assert.ok(
        !res.body.polishes.some((p) => p.id === shadeId),
        `searching "${term}" must not surface the owner's polish`
      );
      assertNoOwnerData(res.body, `attacker search "${term}"`);
    }

    const ownerSearch = await api(`/polishes?search=${encodeURIComponent(OWNER_NOTES)}&pageSize=250`, {
      headers: OWNER,
    });
    assert.ok(
      ownerSearch.body.polishes.some((p) => p.id === shadeId),
      "positive control: owner can search by their own notes"
    );
  });

  await t.test("attacker cannot spoof ownership via userId query params", { skip: SKIP_OWNER_ID_SPOOF }, async () => {
    const res = await api(
      `/polishes?search=${encodeURIComponent(SHADE_NAME)}&scope=collection&userId=${OWNER_ID}&user_id=${OWNER_ID}&pageSize=250`,
      { headers: ATTACKER }
    );
    assert.equal(res.status, 200);
    assert.ok(!res.body.polishes.some((p) => p.id === shadeId), "query userId must be ignored");
    assertNoOwnerData(res.body, "attacker spoofed-query list");
  });

  // ── Inventory writes ────────────────────────────────────────────────────
  // DELETE runs before PUT: PUT upserts a row into the *attacker's own* inventory, after which an
  // attacker DELETE would legitimately remove that row.
  await t.test("attacker DELETE is rejected and the owner's row survives", async () => {
    const res = await api(`/polishes/${shadeId}`, { method: "DELETE", headers: ATTACKER, body: { confirmed: true } });
    assertRejected(res, "attacker DELETE");
    assertOwnerRowUnchanged(await ownerView(), "after attacker DELETE");
  });

  await t.test("attacker PUT cannot modify the owner's row", async () => {
    // PUT /polishes/{id} upserts into the caller's own inventory, so it may return 200 — the
    // requirement is that the owner's row is untouched.
    const res = await api(`/polishes/${shadeId}`, {
      method: "PUT",
      headers: ATTACKER,
      // userId/user_id in the body (when the owner id is known) must be ignored in favor of the
      // authenticated caller.
      body: {
        quantity: 0,
        notes: "pwned",
        rating: 1,
        tags: ["pwned"],
        ...(OWNER_ID !== null ? { userId: OWNER_ID, user_id: OWNER_ID } : {}),
      },
    });
    assert.ok(res.status < 500, `attacker PUT → ${res.status} ${res.text.slice(0, 200)}`);
    assertNoOwnerData(res.body, "attacker PUT response");
    assertOwnerRowUnchanged(await ownerView(), "after attacker PUT");
  });

  await t.test("attacker POST with a spoofed userId lands in the attacker's inventory", { skip: SKIP_OWNER_ID_SPOOF }, async () => {
    const spoofName = `ACL Spoof ${RUN_ID}`;
    const spoofNotes = `attacker-notes-${RUN_ID}`;
    const res = await api("/polishes", {
      method: "POST",
      headers: ATTACKER,
      body: { brand: TEST_BRAND, name: spoofName, finish: "creme", quantity: 1, notes: spoofNotes, userId: OWNER_ID, user_id: OWNER_ID },
    });
    assert.equal(res.status, 201, `attacker POST → ${res.status} ${res.text.slice(0, 200)}`);
    const spoofId = res.body.id;

    const asAttacker = await api(`/polishes/${spoofId}`, { headers: ATTACKER });
    assert.equal(asAttacker.status, 200);
    assert.equal(asAttacker.body.notes, spoofNotes, "item belongs to the attacker");

    const asOwner = await api(`/polishes/${spoofId}`, { headers: OWNER });
    assert.ok([200, 404].includes(asOwner.status), `owner GET → ${asOwner.status}`);
    if (asOwner.status === 200) {
      assert.ok(asOwner.body.inventoryItemId == null, "spoofed POST must not create an owner inventory row");
    }
    const ownerCollection = await api(
      `/polishes?search=${encodeURIComponent(spoofName)}&scope=collection&pageSize=250`,
      { headers: OWNER }
    );
    assert.ok(!ownerCollection.body.polishes.some((p) => p.id === spoofId), "not in owner's collection");
    // Cleaned up by deleteTestPolishes(ATTACKER) in t.after.
  });

  // ── Capture sessions ────────────────────────────────────────────────────
  await t.test("setup: owner starts a capture session", async () => {
    const res = await api("/capture/start", {
      method: "POST",
      headers: OWNER,
      body: { metadata: { source: `acl-e2e-${RUN_ID}` } },
    });
    assert.equal(res.status, 201, `capture start → ${res.status} ${res.text}`);
    captureId = res.body.captureId;
    assert.ok(captureId);
  });

  if (captureId) {
    await t.test("attacker cannot read or drive the owner's capture session", async () => {
      const before = await api(`/capture/${captureId}/status`, { headers: OWNER });
      assert.equal(before.status, 200);

      assertRejected(await api(`/capture/${captureId}/status`, { headers: ATTACKER }), "attacker status");
      assertRejected(
        await api(`/capture/${captureId}/frame`, {
          method: "POST",
          headers: ATTACKER,
          body: { frameType: "other", imageBlobUrl: TINY_PNG_DATA_URL },
        }),
        "attacker frame"
      );
      assertRejected(
        await api(`/capture/${captureId}/finalize`, { method: "POST", headers: ATTACKER, body: {} }),
        "attacker finalize"
      );
      assertRejected(
        await api(`/capture/${captureId}/answer`, { method: "POST", headers: ATTACKER, body: { answer: "skip" } }),
        "attacker answer"
      );
      assertRejected(
        await api(`/capture/${captureId}/dismiss`, { method: "POST", headers: ATTACKER }),
        "attacker dismiss"
      );

      // Saving a polish "from" the owner's session: refused, and nothing is written.
      const name = `ACL Capture ${RUN_ID}`;
      const created = await api("/polishes", {
        method: "POST",
        headers: ATTACKER,
        body: { brand: TEST_BRAND, name, finish: "creme", status: "owned", quantity: 1, captureId },
      });
      assert.equal(created.status, 404, `attacker create → ${created.status} ${created.text}`);
      const found = await api(`/polishes?search=${encodeURIComponent(name)}&pageSize=250`, { headers: ATTACKER });
      assert.equal(found.status, 200);
      assert.ok(!found.body.polishes.some((p) => p.name === name), "the refused create left a shade behind");

      // PUT with a status, without one, and as a plain edit, on a polish of the attacker's own and
      // on one they do not hold.
      const own = await api("/polishes", {
        method: "POST",
        headers: ATTACKER,
        body: { brand: TEST_BRAND, name: `ACL Own ${RUN_ID}`, finish: "creme", status: "wishlist", quantity: 0, notes: "before" },
      });
      assert.equal(own.status, 201, own.text);
      // Made here, not picked from the catalog: the other suites add shades for this same user (#632).
      await db.connect();
      unheldShadeId = await createTestShade(db, { brand: TEST_BRAND, name: `ACL Unheld ${RUN_ID}` });
      const unheld = await api(`/polishes/${unheldShadeId}`, { headers: ATTACKER });
      assert.equal(unheld.status, 200, `the attacker sees the catalog shade → ${unheld.status} ${unheld.text}`);
      assert.equal(unheld.body.inventoryItemId ?? null, null, "the attacker does not hold it");
      for (const id of [own.body.id, unheldShadeId]) {
        const row = async () => {
          const { body: p } = await api(`/polishes/${id}`, { headers: ATTACKER });
          return [p.inventoryItemId ?? null, p.status ?? null, p.quantity ?? null, p.notes ?? null];
        };
        const rowBefore = await row();
        for (const body of [{ status: "owned", quantity: 1 }, { quantity: 5 }, { notes: "after" }, { status: "archived" }]) {
          const res = await api(`/polishes/${id}`, { method: "PUT", headers: ATTACKER, body: { ...body, captureId } });
          assert.equal(res.status, 404, `attacker PUT ${JSON.stringify(body)} → ${res.status} ${res.text}`);
          assert.deepEqual(await row(), rowBefore, `attacker PUT ${JSON.stringify(body)} changed the row`);
        }
      }

      for (const path of [`/capture/${captureId}/status`, `/capture/${captureId}/finalize`, `/capture/${captureId}/dismiss`]) {
        const res = await api(path, { method: path.endsWith("status") ? "GET" : "POST", body: path.endsWith("status") ? undefined : {} });
        assert.equal(res.status, 401, `${path} without auth → ${res.status}`);
      }

      const after = await api(`/capture/${captureId}/status`, { headers: OWNER });
      assert.equal(after.status, 200);
      assert.equal(after.body.status, before.body.status, "owner's capture status changed");
      assert.equal(
        after.body.metadata?.pipeline?.ingest?.framesReceived ?? 0,
        before.body.metadata?.pipeline?.ingest?.framesReceived ?? 0,
        "attacker managed to add a frame to the owner's session"
      );
    });
  }

  // ── Admin routes ────────────────────────────────────────────────────────
  await t.test("regular user is rejected from admin routes", async () => {
    for (const [method, path] of [
      ["GET", "/ingestion/jobs"],
      ["GET", "/users-admin"],
      ["GET", "/invitations-admin"],
      ["GET", "/reference-admin/jobs"],
      ["POST", `/polishes/${shadeId}/recalc-hex`],
      ["GET", "/shades-admin/review"],
      ["GET", `/shades-admin/review/${shadeId}/candidates`],
      ["POST", `/shades-admin/review/${shadeId}/approve`],
      ["POST", `/shades-admin/review/${shadeId}/merge`],
      ["POST", `/shades-admin/review/${shadeId}/reject`],
      ["POST", "/shades-admin/retailer-code-names/backfill"],
      ["POST", "/shades-admin/collection-names/backfill"],
      ["POST", "/shades-admin/name-duplicates/backfill"],
      ["POST", "/shades-admin/private-matches/backfill"],
      ["POST", "/shades-admin/split-brands/backfill"],
      ["POST", "/ingestion-admin/stranded-jobs/backfill"],
      ["POST", "/ingestion-admin/batch-files/cleanup"],
    ]) {
      const res = await api(path, { method, headers: OWNER, body: method === "POST" ? {} : undefined });
      assert.equal(res.status, 403, `${method} ${path} as regular user → ${res.status}`);
    }
  });

  // ── Media ───────────────────────────────────────────────────────────────
  await t.test("image proxy rejects forged and tampered ids", async (st) => {
    // Find a server-minted /api/images/ URL in the owner's view of the catalog.
    let imageUrl = null;
    const list = await api("/polishes?pageSize=250", { headers: OWNER });
    for (const p of list.body?.polishes || []) {
      const candidates = [p.swatchImageUrl, ...(p.sourceImageUrls || [])].filter(Boolean);
      imageUrl = candidates.find((u) => u.includes("/api/images/")) || null;
      if (imageUrl) break;
    }

    if (!imageUrl) {
      // Still check that hand-crafted ids for plausible blob URLs are refused.
      const forged = b64url("http://127.0.0.1:10000/devstoreaccount1/source-images/forged/acl.png");
      assertImageIdRejected(await api(`/images/${forged}`), "forged unsigned id");
      const forgedV3 = forgeV3Id("http://127.0.0.1:10000/devstoreaccount1/nail-photos/forged/acl.png");
      assertImageIdRejected(await api(`/images/${encodeURIComponent(forgedV3)}`), "forged v3 owner-scoped id");
      st.diagnostic("No proxied image URLs in the dev data; only the forged-id checks ran.");
      return;
    }

    const legitId = decodeURIComponent(new URL(imageUrl).pathname.split("/").pop());
    const legit = await api(`/images/${encodeURIComponent(legitId)}`, { timeoutMs: 30000 });
    assert.ok(legit.status === 200 || legit.status === 404, `server-minted id → ${legit.status}`);

    // Minted ids are `v2.<payload>.<exp>.<signature>`. Each forgery keeps that envelope and changes
    // only the part under test, so it exercises signature / URL binding, not format parsing.
    const [version, payload, exp, signature] = legitId.split(".");
    assert.equal(version, "v2", `unexpected image id format: ${legitId}`);
    const storageUrl = fromB64url(payload);
    // Flip the FIRST character: the last base64url char of a 32-byte MAC carries unused bits,
    // so changing it can decode to the same signature.
    const flipped = (signature[0] === "A" ? "B" : "A") + signature.slice(1);
    const otherBlob = storageUrl.replace(/[^/]+$/, `forged-${RUN_ID}.png`);

    const attempts = {
      "unsigned id (plain base64url of the real storage URL)": b64url(storageUrl),
      "empty signature": `${version}.${payload}.${exp}.`,
      "garbage signature": `${version}.${payload}.${exp}.${b64url("not-a-real-mac")}`,
      "flipped signature character": `${version}.${payload}.${exp}.${flipped}`,
      "valid signature transplanted onto another blob": `${version}.${b64url(otherBlob)}.${exp}.${signature}`,
      // Owner-scoped envelope (#227) for the same blob, signed with the attacker's key. Rejected
      // on the signature, before any auth lookup or blob read, with or without a token.
      "forged v3 owner-scoped envelope": forgeV3Id(storageUrl, exp),
      "forged v3 owner-scoped envelope for a private container":
        forgeV3Id(storageUrl.replace(/\/source-images\//, "/nail-photos/"), exp),
    };
    for (const [label, id] of Object.entries(attempts)) {
      assertImageIdRejected(await api(`/images/${encodeURIComponent(id)}`), label);
    }
    assertImageIdRejected(
      await api(`/images/${encodeURIComponent(attempts["forged v3 owner-scoped envelope"])}`, { headers: ATTACKER }),
      "forged v3 owner-scoped envelope with the attacker's token"
    );
  });

  await t.test("owner-scoped (v3) image ids require the owner's token (#227)", async (st) => {
    const privateImageUrl = process.env.E2E_PRIVATE_IMAGE_URL?.trim();
    if (!privateImageUrl) {
      st.diagnostic("E2E_PRIVATE_IMAGE_URL is not set (dev seed has no private media); owner-scoped image case skipped.");
      st.skip("set E2E_PRIVATE_IMAGE_URL to a server-minted v3 /api/images/ URL owned by the E2E owner");
      return;
    }
    const id = decodeURIComponent(new URL(privateImageUrl, `${BASE}/`).pathname.split("/").pop());
    assert.match(id, /^v3\./, `E2E_PRIVATE_IMAGE_URL must carry a v3 id, got ${id}`);
    const path = `/images/${encodeURIComponent(id)}`;

    const owner = await fetch(`${BASE}${path}`, { headers: OWNER, signal: AbortSignal.timeout(30000) });
    await owner.arrayBuffer();
    assert.equal(owner.status, 200, `owner → ${owner.status}`);
    assert.match(owner.headers.get("cache-control") || "", /^private,/);
    assert.doesNotMatch(owner.headers.get("cache-control") || "", /public/);
    assert.ok(
      (owner.headers.get("vary") || "").toLowerCase().split(",").map((v) => v.trim()).includes("authorization"),
      `Vary must include Authorization, got ${owner.headers.get("vary")}`
    );

    const attacker = await api(path, { headers: ATTACKER });
    assert.equal(attacker.status, 403, `attacker → ${attacker.status}`);
    const anonymous = await api(path);
    assert.equal(anonymous.status, 401, `no token → ${anonymous.status}`);
  });
  await t.test("private nail photos are owner-only (#270)", async (st) => {
    const { inventoryItemId } = await ownerView();
    assert.ok(inventoryItemId, "owner has an inventory row");
    const path = `/inventory/${inventoryItemId}/nail-photo`;
    // A tiny JPEG with a GPS EXIF tag; the server must strip it.
    const sharp = require("sharp");
    const jpeg = await sharp({ create: { width: 16, height: 8, channels: 3, background: "#c81e5a" } })
      .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } })
      .jpeg()
      .toBuffer();
    const body = { image: `data:image/jpeg;base64,${jpeg.toString("base64")}` };

    for (const [method, reqBody] of [["GET"], ["PUT", body], ["DELETE"]]) {
      const res = await api(path, { method, headers: ATTACKER, body: reqBody });
      assert.equal(res.status, 404, `attacker ${method} ${path} → ${res.status}`);
      const anonymous = await api(path, { method, body: reqBody });
      assert.equal(anonymous.status, 401, `anonymous ${method} ${path} → ${anonymous.status}`);
    }

    const upload = await api(path, { method: "PUT", headers: OWNER, body, timeoutMs: 60000 });
    if (upload.status === 503) {
      st.diagnostic("Blob storage is not configured on the host; nail-photo upload cases skipped.");
      return;
    }
    assert.ok([200, 201].includes(upload.status), `owner upload → ${upload.status} ${upload.text}`);
    const imageUrl = upload.body.photo.imageUrl;
    assert.match(imageUrl, /\/api\/images\/v3\./, "owner gets an owner-scoped v3 URL");
    assertNoBlobStorageUrls(upload.body, "no raw blob URL in the response");

    try {
      const id = decodeURIComponent(new URL(imageUrl).pathname.split("/").pop());
      const imagePath = `/images/${encodeURIComponent(id)}`;
      const owner = await fetch(`${BASE}${imagePath}`, { headers: OWNER, signal: AbortSignal.timeout(30000) });
      const bytes = Buffer.from(await owner.arrayBuffer());
      assert.equal(owner.status, 200, `owner image → ${owner.status}`);
      assert.equal((await sharp(bytes).metadata()).exif, undefined, "stored photo carries no EXIF");
      assert.equal((await api(imagePath, { headers: ATTACKER })).status, 403, "attacker cannot read the photo");
      assert.equal((await api(imagePath)).status, 401, "anonymous cannot read the photo");
      assert.equal((await api(path, { headers: ATTACKER })).status, 404, "attacker still sees nothing");
    } finally {
      const removed = await api(path, { method: "DELETE", headers: OWNER });
      assert.equal(removed.status, 204, `owner delete → ${removed.status}`);
    }
  });
});
