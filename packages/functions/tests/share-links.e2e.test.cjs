/**
 * Shared wishlist and shared look links (#1004) against a live local host and its Postgres: what a
 * stranger with the link sees and does not see, renaming, replacing and turning off, and that another
 * signed-in person can do none of it.
 *
 * Creates its own people, a brand and shades, and removes them at the end. Every public read comes from
 * its own IP address (X-Forwarded-For), so the per-IP limit only counts in the test about it.
 *
 * Skips when the host or Postgres cannot be reached or the host has SHAREABLE_WISHLIST_ENABLED or
 * SHAREABLE_LOOKS_ENABLED off, unless E2E_REQUIRE_HOST=true (CI's "API E2E" job, which has both on).
 *
 * Run: node --test tests/share-links.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { templateOfLook } = require("swatchwatch-shared");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const MAX_ITEMS = 500;
const SECRET = `secret-note-${RUN_ID}`;
const PRIVATE_NAME = `My Private Mix ${RUN_ID}`;

let db = null;
let unavailable = null;
let brandId = null;
const people = [];

async function api(route, { method = "GET", userId, body, headers = {} } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      ...(userId ? { Authorization: `Bearer dev:${userId}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // The host's own 404 for an unknown route has no JSON.
  }
  return { status: response.status, headers: response.headers, json, text };
}

let visits = Date.now() % 1_000_000;
const freshIp = () => {
  visits += 1;
  return `10.${(visits >> 16) & 255}.${(visits >> 8) & 255}.${visits & 255}`;
};
/** Open a link as a stranger: no sign-in. */
const visit = (thing, token, ip = freshIp()) =>
  api(`/shared-${thing}`, { method: "POST", body: { token }, headers: { "X-Forwarded-For": ip } });

const wishlistShare = (userId, method = "GET", body) => api("/wishlist-share", { userId, method, body });
const lookShare = (userId, method = "GET", body) => api("/look-share", { userId, method, body });
const endLook = (userId, key) => api(`/look-share?key=${encodeURIComponent(key)}`, { userId, method: "DELETE" });

async function person(label) {
  const externalId = `e2e-share-${RUN_ID}-${label}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, email, role) VALUES ($1, $1, $1 || '@example.test', 'user') RETURNING user_id::text AS id`,
    [externalId]
  );
  const id = Number(created.rows[0].id);
  people.push(id);
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [id, externalId]);
  return id;
}

/** Shades of this run's brand; returns their ids. */
async function shades(names, { status = "active", createdBy = null } = {}) {
  const result = await db.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, finish, finishes, status, created_by_user_id, vendor_hex)
     SELECT $1, name, 'creme', ARRAY['creme'], $3, $4, '#AA3355' FROM unnest($2::text[]) AS name
     RETURNING shade_id::text AS id`,
    [brandId, names, status, createdBy]
  );
  return result.rows.map((row) => row.id);
}

const hold = (userId, shadeIds, status) =>
  db.query(
    `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status, notes, purchase_price, purchase_currency)
     SELECT $1, id, 3, $3, $4, 98.76, 'CHF' FROM unnest($2::bigint[]) AS id`,
    [userId, shadeIds, status, SECRET]
  );

const saveLook = (userId, id, steps, templateId = "office-neutral") =>
  api("/looks", {
    method: "POST",
    userId,
    body: {
      id,
      templateId,
      name: `Look name ${SECRET}`,
      vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: true },
      steps,
    },
  });
const chip = (hex) => [{ role: "base", label: "Base", hex, source: "template" }];

before(async () => {
  try {
    const { Client } = require("pg");
    const client = new Client(pgConfig());
    await client.connect();
    db = client;
  } catch (error) {
    unavailable = `Postgres is not reachable (${error.message})`;
    return;
  }
  const flags = await api("/config/flags").catch((error) => ({ status: 0, error }));
  if (flags.status !== 200) unavailable = `GET ${BASE}/config/flags answered ${flags.status || flags.error}`;
  else if (!flags.json.flags.shareableWishlist || !flags.json.flags.shareableLooks) {
    unavailable = "SHAREABLE_WISHLIST_ENABLED and SHAREABLE_LOOKS_ENABLED are not both on for this host";
  }
  if (unavailable) return;
  // `__TEST__`: the account-deletion suite, which can run beside this one, leaves such brands out of its count.
  const brand = await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id`, [`__TEST__SHARE_${RUN_ID}`]);
  brandId = brand.rows[0].brand_id;
});

after(async () => {
  if (!db) return;
  for (const table of ["look_share", "user_look", "wishlist_share", "user_inventory_item"]) {
    await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1::bigint[])`, [people]);
  }
  if (brandId) {
    await db.query(`DELETE FROM shade WHERE brand_id = $1`, [brandId]);
    await db.query(`DELETE FROM brand WHERE brand_id = $1`, [brandId]);
  }
  for (const table of ["user_external_identities", "app_user"]) {
    await db.query(`DELETE FROM ${table} WHERE user_id = ANY($1::bigint[])`, [people]);
  }
  await db.end();
});

function ready(t) {
  if (!unavailable) return true;
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
  t.skip(unavailable);
  return false;
}

test("the owner's routes need a sign-in", async (t) => {
  if (!ready(t)) return;
  for (const route of ["/wishlist-share", "/look-share"]) {
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      assert.equal((await api(route, { method, body: method === "GET" ? undefined : {} })).status, 401, `${method} ${route}`);
    }
  }
  assert.equal((await api("/wishlist-share/rotate", { method: "POST" })).status, 401);
});

test("a wishlist link: share, view, rename, replace, turn off, and nobody else's business", async (t) => {
  if (!ready(t)) return;
  const [ada, bea] = [await person("ada"), await person("bea")];
  await hold(ada, await shades(["Wished One", "Wished Two"]), "wishlist");
  await hold(ada, await shades(["Owned One"]), "owned");
  await hold(ada, await shades([PRIVATE_NAME], { status: "user_submitted", createdBy: ada }), "wishlist");
  await hold(bea, await shades(["Bea's Wish"]), "wishlist");

  const off = (await wishlistShare(ada)).json;
  assert.deepEqual([off.enabled, off.token, off.wishlistCount, off.hiddenCount], [false, null, 2, 1]);
  assert.equal((await wishlistShare(ada, "PATCH", { displayName: "Ada" })).json.code, "share_off", "a rename shares nothing");
  assert.equal((await wishlistShare(ada)).json.enabled, false);

  const { token, path: page } = (await wishlistShare(ada, "POST", { displayName: "Ada" })).json;
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(page, `/w/?token=${token}`);
  const seen = await visit("wishlist", token);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(seen.json).sort(), ["displayName", "items", "totalCount"]);
  assert.deepEqual([seen.json.displayName, seen.json.totalCount], ["Ada", 2]);
  assert.deepEqual(seen.json.items.map((item) => item.name), ["Wished One", "Wished Two"]);
  for (const item of seen.json.items) assert.deepEqual(Object.keys(item).sort(), ["brand", "estimated", "finishes", "hex", "imageUrl", "name", "topper"]);
  for (const secret of [SECRET, PRIVATE_NAME, "Owned One", "example.test", "98.76", "CHF", `e2e-share-${RUN_ID}`]) {
    assert.ok(!seen.text.includes(secret), `a stranger must not see ${secret}`);
  }

  // Bea sees, renames, replaces and turns off only her own link; she has none.
  assert.equal((await wishlistShare(bea)).json.token, null);
  assert.equal((await wishlistShare(bea, "PATCH", { displayName: "Mallory" })).status, 404);
  assert.equal((await api("/wishlist-share/rotate", { method: "POST", userId: bea })).status, 404);
  assert.equal((await wishlistShare(bea, "DELETE")).status, 200);
  const beas = (await wishlistShare(bea, "POST", {})).json.token;
  assert.deepEqual((await visit("wishlist", beas)).json.items.map((item) => item.name), ["Bea's Wish"]);
  assert.equal((await visit("wishlist", token)).json.displayName, "Ada");

  const renamed = (await wishlistShare(ada, "PATCH", { displayName: "Ada L." })).json;
  assert.deepEqual([renamed.displayName, renamed.token], ["Ada L.", token]);
  assert.equal((await visit("wishlist", token)).json.displayName, "Ada L.");

  const next = (await api("/wishlist-share/rotate", { method: "POST", userId: ada })).json.token;
  assert.notEqual(next, token);
  assert.equal((await visit("wishlist", token)).status, 404, "the replaced link is gone at once");
  assert.equal((await visit("wishlist", next)).json.displayName, "Ada L.");

  assert.equal((await wishlistShare(ada, "DELETE")).json.enabled, false);
  assert.equal((await visit("wishlist", next)).status, 404, "off means off at once");
  assert.equal((await wishlistShare(ada, "PATCH", { displayName: "Ada" })).status, 404, "a stale tab cannot turn it back on");
  assert.equal((await visit("wishlist", next)).status, 404);
  assert.equal((await visit("wishlist", beas)).status, 200, "Bea's link is still hers");
});

test("a long wishlist is cut, and says how long it is", async (t) => {
  if (!ready(t)) return;
  const ada = await person("long");
  await hold(ada, await shades(Array.from({ length: MAX_ITEMS + 1 }, (_, n) => `Long ${n}`)), "wishlist");
  const { token } = (await wishlistShare(ada, "POST", {})).json;
  const { json } = await visit("wishlist", token);
  assert.equal(json.items.length, MAX_ITEMS);
  assert.equal(json.totalCount, MAX_ITEMS + 1);
  await db.query(`DELETE FROM user_inventory_item WHERE user_id = $1`, [ada]);
  const empty = (await visit("wishlist", token)).json;
  assert.deepEqual([empty.items, empty.totalCount], [[], 0]);
});

test("a look link: share, view, rename, turn off, delete, and nobody else's business", async (t) => {
  if (!ready(t)) return;
  const [ada, bea] = [await person("look-ada"), await person("look-bea")];
  const [catalogId] = await shades(["Look Red"]);
  const [privateId] = await shades([`${PRIVATE_NAME} 2`], { status: "user_submitted", createdBy: ada });
  const key = `office-neutral:${catalogId},${privateId}`;
  const save = () =>
    saveLook(ada, key, [
      { role: "base", label: "Base", hex: "#E8D5C4", source: "owned", shadeId: catalogId, brand: "x", name: "Look Red" },
      { role: "accent", label: "Accent nail", hex: "#123456", source: "owned", shadeId: privateId, brand: "x", name: PRIVATE_NAME },
    ]);
  assert.equal((await lookShare(ada, "POST", { lookKey: key })).status, 404, "an unsaved look cannot be shared");
  assert.equal((await save()).status, 201);
  assert.equal((await lookShare(ada, "PATCH", { lookKey: key, displayName: "Ada" })).json.code, "share_off");

  const { token } = (await lookShare(ada, "POST", { lookKey: key, displayName: "Ada" })).json;
  const seen = await visit("look", token);
  assert.equal(seen.status, 200);
  assert.equal(seen.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(seen.json).sort(), ["displayName", "steps", "templateId", "vibe"]);
  assert.deepEqual(seen.json.steps.map((step) => [step.name, step.hex]), [["Look Red", "#AA3355"], [null, "#123456"]]);
  for (const secret of [SECRET, PRIVATE_NAME, "owned", "example.test", `e2e-share-${RUN_ID}`]) {
    assert.ok(!seen.text.includes(secret), `a stranger must not see ${secret}`);
  }
  assert.equal((await visit("wishlist", token)).status, 404, "a look's token opens no wishlist");

  assert.deepEqual((await lookShare(bea)).json.shares, []);
  assert.equal((await lookShare(bea, "POST", { lookKey: key, displayName: "Mallory" })).status, 404);
  assert.equal((await lookShare(bea, "PATCH", { lookKey: key, displayName: "Mallory" })).status, 404);
  assert.equal((await endLook(bea, key)).json.enabled, false);
  assert.equal((await visit("look", token)).json.displayName, "Ada");

  const renamed = (await lookShare(ada, "PATCH", { lookKey: key, displayName: null })).json;
  assert.deepEqual([renamed.displayName, renamed.token], [null, token]);

  assert.equal((await endLook(ada, key)).json.enabled, false);
  const gone = await visit("look", token);
  assert.deepEqual([gone.status, gone.json.code], [410, "share_revoked"]);
  assert.equal((await lookShare(ada, "PATCH", { lookKey: key, displayName: "Ada" })).status, 404, "a stale tab makes no new link");
  assert.deepEqual((await lookShare(ada)).json.shares, []);

  await lookShare(ada, "POST", { lookKey: key, displayName: "Ada" });
  await endLook(ada, key);
  const reshared = (await lookShare(ada, "POST", { lookKey: key })).json;
  assert.equal(reshared.displayName, null, "the ended link's name is not published again unasked");
  const again = reshared.token;
  assert.notEqual(again, token);
  assert.equal((await visit("look", token)).status, 404);
  assert.equal((await visit("look", again)).status, 200);
  assert.equal((await api(`/looks?key=${encodeURIComponent(key)}`, { method: "DELETE", userId: ada })).status, 204);
  assert.equal((await visit("look", again)).status, 404, "a deleted look's link is gone at once");
});

test("two people who saved the same look each share their own", async (t) => {
  if (!ready(t)) return;
  const [ada, bea] = [await person("same-ada"), await person("same-bea")];
  const key = "office-neutral:-";
  assert.equal((await saveLook(ada, key, chip("#AA0000"))).status, 201);
  assert.equal((await saveLook(bea, key, chip("#0000BB"))).status, 201);
  const adas = (await lookShare(ada, "POST", { lookKey: key, displayName: "Ada" })).json.token;
  const beas = (await lookShare(bea, "POST", { lookKey: key, displayName: "Bea" })).json.token;
  assert.notEqual(adas, beas);
  const seen = async (token) => {
    const { json } = await visit("look", token);
    return [json.displayName, json.steps.map((step) => step.hex)];
  };
  assert.deepEqual(await seen(adas), ["Ada", ["#AA0000"]]);
  assert.deepEqual(await seen(beas), ["Bea", ["#0000BB"]]);

  await endLook(bea, key);
  assert.equal((await visit("look", beas)).status, 410);
  assert.deepEqual(await seen(adas), ["Ada", ["#AA0000"]]);
});

test("a shared look from Trending now carries what its page is named from", async (t) => {
  if (!ready(t)) return;
  const ada = await person("trend");
  const templateId = "arriving-now-0a1b2c3d-french";
  const steps = [
    { role: "base", label: "Base", hex: "#1F4D2E", source: "template" },
    { role: "accent", label: "Tip", hex: "#F7D6E0", source: "template" },
    { role: "accent", label: "Accent nail", hex: "#1F3A93", source: "template" },
  ];
  assert.equal((await saveLook(ada, `${templateId}:-,-,-`, steps, templateId)).status, 201);
  const { token } = (await lookShare(ada, "POST", { lookKey: `${templateId}:-,-,-` })).json;
  const { status, json } = await visit("look", token);
  assert.equal(status, 200);
  assert.equal(templateOfLook(json.templateId, json.steps).name, "Arriving now: French tips");
  assert.deepEqual(templateOfLook(json.templateId, json.steps).steps.map((step) => step.colorName), ["dark green", "pale pink", "dark blue"]);
});

test("a link's token goes in the body: the old address with the token in it is gone", async (t) => {
  if (!ready(t)) return;
  const ada = await person("body");
  const { token } = (await wishlistShare(ada, "POST", {})).json;
  assert.equal((await api(`/wishlist/${token}`)).status, 404);
  const key = "office-neutral:-";
  await saveLook(ada, key, chip("#AA0000"));
  const lookToken = (await lookShare(ada, "POST", { lookKey: key })).json.token;
  assert.equal((await api(`/look/${lookToken}`)).status, 404);
  assert.equal((await visit("look", lookToken)).status, 200);
  assert.equal((await api("/shared-wishlist", { method: "POST", body: {}, headers: { "X-Forwarded-For": freshIp() } })).status, 404);
  // The site of the first beta releases sends it in a header, to one address for every link.
  for (const [route, shared] of [["/wishlist/shared", token], ["/look/shared", lookToken]]) {
    const byHeader = (authorization) => api(route, { headers: { "X-Forwarded-For": freshIp(), ...(authorization ? { Authorization: authorization } : {}) } });
    const answer = await byHeader(`Share ${shared}`);
    assert.deepEqual([answer.status, answer.headers.get("cache-control")], [200, "no-store"], route);
    for (const wrong of [undefined, `Bearer ${shared}`]) assert.equal((await byHeader(wrong)).status, 404, `${route} ${String(wrong).slice(0, 6)}`);
  }
  assert.equal((await visit("wishlist", token)).status, 200);
});

test("too many visits from one address are told to wait, others are not", async (t) => {
  if (!ready(t)) return;
  const ada = await person("limit");
  const { token } = (await wishlistShare(ada, "POST", {})).json;
  const ip = freshIp();
  const answers = await Promise.all(Array.from({ length: 45 }, () => visit("wishlist", token, ip)));
  const limited = answers.find((answer) => answer.status === 429);
  assert.ok(limited, `all of ${answers.length} visits were answered`);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal((await visit("wishlist", token)).status, 200);
});
