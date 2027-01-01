/**
 * Thermals with two colors (#1070) against a live host and its Postgres: label, promote, check, undo; who
 * sees the second color and who does not; search, sort and `within=` by either color, in SQL as in the
 * shared rule; what a merge keeps.
 *
 * Creates its own people, a brand and shades, and removes them at the end. Skips without a host or
 * Postgres, unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/multi-color.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { classifyHexToGapCell, gapCellKey, nearestDistance, undertone } = require("swatchwatch-shared");
const { mergeShadeInto } = require("../dist/lib/shade-review");
const { EXTRA_COLOR_JOIN_SQL, NEAR_HEX_TIER_SQL, buildNearHexDistanceSql } = require("../dist/lib/near-hex");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const BRAND = `__TEST__THERMAL__${RUN}`;
const PLUM = "#4B1F47";
const PINK = "#F4C2C2";

let db = null;
let unavailable = null;
let brandId;
const people = {};

async function api(route, { method = "GET", as = "admin", body, headers = {} } = {}) {
  const response = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      ...(as ? { Authorization: `Bearer dev:${people[as]}` } : {}),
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
    // A CSV, or the host's own 404.
  }
  return { status: response.status, json, text };
}

async function shade(name, { hex = PLUM, column = "vendor_hex", finishes = ["thermal"], owner = null } = {}) {
  const { rows } = await db.query(
    `INSERT INTO shade (brand_id, shade_name_canonical, finish, finishes, status, created_by_user_id, ${column})
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING shade_id::text AS id`,
    [brandId, `${name} ${RUN}`, finishes[0] ?? null, finishes, owner ? "user_submitted" : "active", owner, hex]
  );
  return rows[0].id;
}
const giveExtra = (id, hex, role = "warm") =>
  db.query(`INSERT INTO shade_extra_color (shade_id, position, hex, role) VALUES ($1, 1, $2, $3)`, [id, hex, role]);
const extraOf = async (id) =>
  (await db.query(`SELECT hex, role, checked_at IS NOT NULL AS checked FROM shade_extra_color WHERE shade_id = $1`, [id])).rows[0] ?? null;
const hold = (user, id, status = "owned") =>
  db.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, $3)`, [user, id, status]);
const search = async (hex, extra = "", as = "owner") => {
  const res = await api(`/polishes?brand=${encodeURIComponent(BRAND)}&nearHex=${hex.slice(1)}${extra}`, { as });
  assert.equal(res.status, 200, res.text);
  return res.json;
};

before(async () => {
  try {
    await fetch(`${BASE}/config/flags`, { signal: AbortSignal.timeout(5000) });
    const { Pool } = require("pg");
    const pool = new Pool({ ...pgConfig(), max: 4 });
    await pool.query("SELECT 1");
    db = pool;
  } catch (error) {
    unavailable = `the host or Postgres cannot be reached (${error.message})`;
    return;
  }
  for (const [name, role] of [["admin", "admin"], ["owner", "user"], ["other", "user"]]) {
    const external = `e2e-thermal-${RUN}-${name}`;
    const { rows } = await db.query(
      `INSERT INTO app_user (external_id, handle, email, role) VALUES ($1, $1, $1 || '@example.test', $2) RETURNING user_id`,
      [external, role]
    );
    people[name] = Number(rows[0].user_id);
    await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [people[name], external]);
  }
  brandId = (await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id`, [BRAND])).rows[0].brand_id;
});

after(async () => {
  if (!db) return;
  const ids = Object.values(people);
  await db.query(`DELETE FROM user_inventory_item WHERE user_id = ANY($1::bigint[])`, [ids]);
  await db.query(`DELETE FROM admin_audit_event WHERE actor_user_id = ANY($1::bigint[])`, [ids]);
  await db.query(`DELETE FROM color_training_sample WHERE shade_id IN (SELECT shade_id FROM shade WHERE brand_id = $1)`, [brandId]);
  await db.query(`UPDATE shade SET merged_into_shade_id = NULL, review_status = NULL WHERE brand_id = $1`, [brandId]);
  await db.query(`DELETE FROM shade_alias WHERE shade_id IN (SELECT shade_id FROM shade WHERE brand_id = $1)`, [brandId]);
  await db.query(`DELETE FROM shade WHERE brand_id = $1`, [brandId]);
  await db.query(`DELETE FROM brand WHERE brand_id = $1`, [brandId]);
  await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [ids]);
  await db.end();
});

function scenario(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${unavailable}`);
      return t.skip(unavailable);
    }
    return run(t);
  });
}

scenario("an admin labels both colors, everybody sees them, and one Undo takes both back", async () => {
  const id = await shade("Aurora", { hex: "#50244C", column: "detected_hex" });
  await hold(people.owner, id);
  const label = { shadeId: id, hex: PLUM, extraColor: { hex: PINK, role: "warm" } };

  assert.equal((await api("/hex-labels-admin/labels", { method: "POST", as: "owner", body: label })).status, 403);
  const close = await api("/hex-labels-admin/labels", { method: "POST", body: { ...label, extraColor: { hex: "#4E224A", role: "warm" } } });
  assert.equal(close.status, 400);
  assert.match(close.json.error, /almost the same/);

  const saved = await api("/hex-labels-admin/labels", { method: "POST", body: label });
  assert.equal(saved.status, 201, saved.text);
  assert.equal(await extraOf(id), null, "a label alone changes nothing for users");
  const labelId = saved.json.label.trainingSampleId;
  // The plain labeler saves the first color only: the second one stays on the label.
  const again = await api("/hex-labels-admin/labels", { method: "POST", body: { shadeId: id, hex: PLUM } });
  assert.equal(again.json.label.extraColor.hex, PINK);

  const promoted = await api(`/hex-labels-admin/labels/${labelId}/promote`, { method: "POST" });
  assert.equal(promoted.status, 200, promoted.text);
  assert.equal(promoted.json.extraColor.hex, PINK);
  for (const as of ["owner", "other"]) {
    const polish = (await api(`/polishes/${id}`, { as })).json;
    assert.deepEqual([polish.vendorHex, polish.extraColors], [PLUM, [{ hex: PINK, role: "warm" }]]);
  }
  const csv = await api("/polishes/export?format=csv", { as: "owner" });
  assert.match(csv.text.split("\r\n")[0], /,Other colors,/);
  assert.match(csv.text, /#F4C2C2 \(warm\)/);

  const audit = await db.query(
    `SELECT action, changes->'extraColor' AS extra FROM admin_audit_event WHERE changes->>'shadeId' = $1 ORDER BY created_at`, [id]
  );
  assert.deepEqual(audit.rows, [{ action: "shade.vendor_hex_promote", extra: { from: null, to: { hex: PINK, role: "warm" } } }]);

  // Looked at and right; what was not on the screen cannot be called right.
  const check = (body) => api(`/hex-labels-admin/shades/${id}/checked`, { method: "POST", body });
  assert.equal((await check({ displayHex: PLUM, extraHex: "#F4C2C3", role: "warm" })).status, 409);
  assert.equal((await check({ displayHex: PINK, extraHex: PINK, role: "warm" })).status, 409);
  assert.equal((await check({ displayHex: PLUM })).status, 400);
  const checked = await check({ displayHex: PLUM, extraHex: PINK, role: "warm" });
  assert.equal(checked.status, 200, checked.text);
  assert.match(checked.json.extraColor.checkedBy, /^e2e-thermal-/);
  assert.ok(checked.json.extraColor.checkedAt);

  // Swapped: one more audit row, and no longer checked.
  await api("/hex-labels-admin/labels", { method: "POST", body: { ...label, extraColor: { hex: PINK, role: "cold" } } });
  await api(`/hex-labels-admin/labels/${labelId}/promote`, { method: "POST" });
  assert.deepEqual(await extraOf(id), { hex: PINK, role: "cold", checked: false });

  const undone = await api(`/hex-labels-admin/shades/${id}/promotion`, { method: "DELETE" });
  assert.deepEqual([undone.json.vendorHex, undone.json.extraColor], [null, null]);
  const plain = (await api(`/polishes/${id}`, { as: "owner" })).json;
  assert.deepEqual([plain.vendorHex ?? null, plain.detectedHex, plain.extraColors ?? null], [null, "#50244C", null]);
});

scenario("the three lists of thermals: to label, no picture, labeled", async () => {
  const id = await shade("Listed");
  const creme = await shade("Creme", { finishes: ["creme"] });
  await hold(people.owner, id);
  await hold(people.other, id, "wishlist");
  const list = async (state) => (await api(`/hex-labels-admin/thermals?state=${state}&search=${encodeURIComponent(`listed ${BRAND}`)}`)).json;
  const find = async (state) => (await list(state)).items.find((item) => item.shadeId === id);

  const none = await find("no-picture");
  assert.deepEqual([none.owners, none.imageCount, none.markedNoPicture, none.displayHex], [1, 0, false, PLUM]);
  assert.equal(JSON.stringify(none).includes("e2e-thermal-"), false, "a count, never who");
  assert.equal(await find("todo"), undefined, "a thermal without a picture is not offered");

  const image = (await db.query(
    `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256) VALUES ('source', 1, 'https://cdn.example.test/t.png', $1) RETURNING image_id`,
    [`thermal-${RUN}`]
  )).rows[0].image_id;
  try {
    await db.query(`INSERT INTO swatch (shade_id, image_id_original, swatch_type) VALUES ($1, $2, 'source_product')`, [id, image]);
    assert.equal((await find("todo")).imageUrl, "https://cdn.example.test/t.png");
    const mark = (method) => api(`/hex-labels-admin/shades/${id}/no-picture`, { method });
    assert.equal((await mark("POST")).status, 200);
    assert.equal((await mark("POST")).status, 200, "twice is once");
    assert.equal((await find("no-picture")).markedNoPicture, true);
    assert.equal((await mark("DELETE")).status, 200);
    assert.ok(await find("todo"));

    await giveExtra(id, PINK);
    assert.equal((await find("labeled")).extraColor.hex, PINK);
    assert.equal(await find("todo"), undefined);
    assert.ok((await list("labeled")).counts.labeled >= 1);
    const all = JSON.stringify((await api("/hex-labels-admin/thermals?state=no-picture")).json);
    assert.equal(all.includes(`"${creme}"`), false, "only thermals");
  } finally {
    await db.query(`DELETE FROM swatch WHERE image_id_original = $1`, [image]);
    await db.query(`DELETE FROM image_asset WHERE image_id = $1`, [image]);
  }
  assert.equal((await api("/hex-labels-admin/thermals?state=other")).status, 400);
});

scenario("search finds a polish by either color, once, and says which", async () => {
  const thermal = await shade("Search thermal");
  await giveExtra(thermal, PINK);
  const nearPink = await shade("Search pink", { hex: "#F4C6C0", finishes: ["creme"] });
  const guessed = await shade("Search guess", { hex: PINK, column: "name_hex", finishes: ["creme"] });
  const colorless = await shade("Search none", { hex: null });
  await giveExtra(colorless, PINK);
  const mine = (body) => body.polishes.filter(({ id }) => [thermal, nearPink, guessed, colorless].includes(id));

  const byPink = mine(await search(PINK, "&pageSize=250"));
  assert.deepEqual(byPink.map(({ id }) => id), [thermal, nearPink, guessed, colorless], "measured first, nearest first, no color last");
  // hex_to_oklab and hexToOklab differ in the last bits.
  const isZero = (distance) => typeof distance === "number" && distance < 1e-9;
  assert.deepEqual([isZero(byPink[0].colorDistance), byPink[0].colorDistanceRole], [true, "warm"]);
  assert.equal(byPink[1].colorDistanceRole, null);
  assert.equal(byPink[3].colorDistance, null);
  const byPlum = mine(await search(PLUM, "&pageSize=250"))[0];
  assert.deepEqual([byPlum.id, isZero(byPlum.colorDistance), byPlum.colorDistanceRole], [thermal, true, null]);

  const within = await search(`${PINK},${PLUM.slice(1)}`, "&within=0.02&pageSize=250");
  assert.equal(within.polishes.filter(({ id }) => id === thermal).length, 1);
  assert.ok(!within.polishes.some(({ id }) => id === colorless));
  const past = await search(`${PINK},${PLUM.slice(1)}`, "&within=0.02&pageSize=50&page=9");
  assert.deepEqual([past.total, past.polishes.length], [within.total, 0], "the count of a page past the end agrees");

  // The family chips go by the first color only.
  const families = async (family) => mine(await search(PINK, `&family=${family}&pageSize=250`)).map(({ id }) => id);
  assert.ok((await families("purple")).includes(thermal));
  assert.ok(!(await families("pink")).includes(thermal));
  // So do the tone filter and the Gap Map's squares: a thermal is on one square, its first color's.
  const holds = async (filter) => mine(await search(PINK, `&${filter}&pageSize=250`)).some(({ id }) => id === thermal);
  for (const [name, of] of [["tone", undertone], ["gap", (hex) => encodeURIComponent(gapCellKey(classifyHexToGapCell(hex)))]]) {
    assert.notEqual(of(PLUM), of(PINK), `${name} tells the two colors apart`);
    assert.deepEqual([await holds(`${name}=${of(PLUM)}`), await holds(`${name}=${of(PINK)}`)], [true, false], name);
  }

  // Per color, on its own: the color that matched, with its state.
  const nearest = await api(`/catalog/nearest-colors?brand=${encodeURIComponent(BRAND)}&hex=${PINK.slice(1)},${PLUM.slice(1)}`, { as: "owner" });
  const answer = Object.fromEntries(nearest.json.colors.map(({ hex, nearest: found }) => [hex, found]));
  assert.deepEqual([answer[PINK].hex, answer[PINK].role, isZero(answer[PINK].distance)], [PINK, "warm", true]);
  assert.deepEqual([answer[PLUM].hex, "role" in answer[PLUM]], [PLUM, false]);
});

scenario("a private polish's second color stays with its owner, and dupes go by the first color", async () => {
  const mine = await shade("Private", { owner: people.owner });
  await giveExtra(mine, PINK);
  await hold(people.owner, mine);
  assert.equal((await api(`/polishes/${mine}`, { as: "owner" })).json.extraColors.length, 1);
  assert.equal((await api(`/polishes/${mine}`, { as: "other" })).status, 404);
  assert.ok(!(await search(PINK, "&pageSize=250", "other")).polishes.some(({ id }) => id === mine));
  const nearest = await api(`/catalog/nearest-colors?brand=${encodeURIComponent(BRAND)}&hex=${PINK.slice(1)}`, { as: "other" });
  assert.notEqual(nearest.json.colors[0].nearest?.shadeId, mine);

  const pink = await shade("Dupe pink", { hex: PINK, finishes: ["thermal"] });
  const plum = await shade("Dupe plum", { hex: PLUM, finishes: ["thermal"] });
  const dupes = async (id) => (await api(`/polishes/${id}/dupes`, { as: "owner" })).json.dupes.map((dupe) => dupe.shadeId);
  assert.ok((await dupes(plum)).includes(mine));
  assert.ok(!(await dupes(pink)).includes(mine));
});

scenario("the shared wishlist and a shared look do not show the second color", async (t) => {
  const id = await shade("Shared");
  await giveExtra(id, PINK);
  await hold(people.other, id, "wishlist");
  const share = await api("/wishlist-share", { method: "POST", as: "other", body: {} });
  if (share.status === 404) return t.skip("SHAREABLE_WISHLIST_ENABLED is off");
  const { token } = share.json;
  const page = await api("/shared-wishlist", { method: "POST", as: null, body: { token } });
  assert.equal(page.status, 200, page.text);
  assert.ok(page.text.includes(PLUM));
  assert.doesNotMatch(page.text, /extraColor|F4C2C2|warm/i);

  const step = { role: "base", label: "Base", hex: PLUM, source: "owned", shadeId: id, brand: "x", name: "Shared" };
  const vibe = { occasion: "work", mood: "soft", finish: null, ownedOnly: true };
  const lookKey = `office-neutral:${id}`;
  const look = { id: lookKey, templateId: "office-neutral", name: "Thermal", vibe, steps: [step] };
  const saved = await api("/looks", { method: "POST", as: "other", body: look });
  assert.ok(saved.status < 300, saved.text);
  const shared = await api("/look-share", { method: "POST", as: "other", body: { lookKey } });
  assert.ok(shared.status < 300, shared.text);
  const lookPage = await api("/shared-look", { method: "POST", as: null, body: { token: shared.json.token } });
  assert.equal(lookPage.status, 200, lookPage.text);
  assert.ok(lookPage.text.includes(PLUM));
  assert.doesNotMatch(lookPage.text, /extraColor|F4C2C2|"warm"/i);
});

scenario("a merge keeps the survivor's second color, or takes the copy's when it fits", async () => {
  const merge = async (source, target) => {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      await mergeShadeInto(client, { sourceShadeId: Number(source), targetShadeId: Number(target), adminUserId: people.admin, sourceKind: "catalog" });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };
  const pair = async (name, survivor, survivorExtra) => {
    const copy = await shade(`${name} copy`);
    await giveExtra(copy, PINK);
    await db.query(`UPDATE shade_extra_color SET checked_at = now() WHERE shade_id = $1`, [copy]);
    const target = await shade(name, survivor);
    if (survivorExtra) await giveExtra(target, survivorExtra, "cold");
    await merge(copy, target);
    return extraOf(target);
  };
  assert.deepEqual(await pair("Keeps", {}, "#C0E0F0"), { hex: "#C0E0F0", role: "cold", checked: false });
  assert.deepEqual(await pair("Takes", { hex: "#52264E" }), { hex: PINK, role: "warm", checked: false });
  assert.deepEqual(await pair("Colorless", { hex: null }), { hex: PINK, role: "warm", checked: false });
  assert.equal(await pair("Already warm", { hex: "#EFB5B8" }), null, "the survivor's own color is the warm state");
});

scenario("the distance and the role in SQL are the shared rule, for several colors, with ties", async () => {
  const hexes = Array.from({ length: 60 }, (_, i) => `#${((i * 2654435761) >>> 8).toString(16).padStart(6, "0").slice(-6).toUpperCase()}`);
  const targets = ["#8A5A9C", "#1F4D2E", "#F4C2C2"];
  // Every fifth pair is one color twice: the same distance to the last bit, which the first color wins.
  const extras = hexes.map((hex, i) => (i % 5 === 0 ? hex : hexes[hexes.length - 1 - i]));
  for (const asked of [targets.slice(0, 1), targets]) {
    const { sql, roleSql, params } = buildNearHexDistanceSql(asked, 3, { extraColors: true });
    // Stand-ins for the two tables, so this reads nothing and writes nothing.
    const { rows } = await db.query(
      `WITH shade AS (
         SELECT i AS shade_id, hex, (hex_to_oklab(hex))[1] AS oklab_l, (hex_to_oklab(hex))[2] AS oklab_a, (hex_to_oklab(hex))[3] AS oklab_b
         FROM unnest($1::text[]) WITH ORDINALITY AS t(hex, i)
       ), shade_extra_color AS (
         SELECT i AS shade_id, 1 AS position, 'warm' AS role, hex,
                (hex_to_oklab(hex))[1] AS oklab_l, (hex_to_oklab(hex))[2] AS oklab_a, (hex_to_oklab(hex))[3] AS oklab_b
         FROM unnest($2::text[]) WITH ORDINALITY AS t(hex, i)
         WHERE i % 3 <> 0
       )
       SELECT s.hex, xc.hex AS extra, ${sql} AS distance, ${roleSql} AS role
       FROM shade s ${EXTRA_COLOR_JOIN_SQL}`,
      [hexes, extras, ...params]
    );
    assert.equal(rows.length, hexes.length);
    const ties = rows.filter((row) => row.extra === row.hex);
    assert.ok(ties.length >= 5 && ties.every((row) => row.role === null), "the first color wins a tie");
    assert.ok(rows.some((row) => row.role === "warm") && rows.some((row) => row.extra && row.extra !== row.hex && row.role === null));
    for (const row of rows) {
      const polish = { vendorHex: row.hex, extraColors: row.extra ? [{ hex: row.extra, role: "warm" }] : null };
      const expected = asked.map((target) => nearestDistance(polish, target)).reduce((a, b) => (b.distance < a.distance ? b : a));
      assert.ok(Math.abs(row.distance - expected.distance) < 1e-12, row.hex);
      assert.equal(row.role, expected.role, row.hex);
    }
  }
});

scenario("while a polish has one color, looking for a second one changes neither the rows nor their order", async () => {
  for (const targets of [["#8A5A9C"], ["#8A5A9C", "#1F4D2E", "#F4C2C2", "#101010"]]) {
    const order = (distance, join) =>
      `SELECT array_agg(s.shade_id ORDER BY ${NEAR_HEX_TIER_SQL}, ${distance.sql} NULLS LAST, s.shade_id) AS ids,
              count(*) FILTER (WHERE ${distance.sql} <= 0.1) AS within
       FROM shade s ${join}
       WHERE NOT EXISTS (SELECT 1 FROM shade_extra_color own WHERE own.shade_id = s.shade_id)`;
    const plain = buildNearHexDistanceSql(targets, 1);
    const both = buildNearHexDistanceSql(targets, 1, { extraColors: true });
    // One statement, so one snapshot: the other suites add shades meanwhile.
    const { rows } = await db.query(
      `SELECT a.ids = b.ids AS same, a.within = b.within AS same_count, cardinality(a.ids) AS shades
       FROM (${order(plain, "")}) a, (${order(both, EXTRA_COLOR_JOIN_SQL)}) b`,
      plain.params
    );
    assert.deepEqual([rows[0].same, rows[0].same_count], [true, true]);
    assert.ok(rows[0].shades > 20, `the seeded catalog (${rows[0].shades} shades)`);
  }
});
