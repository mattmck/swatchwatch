/**
 * End-to-end test of private shades the catalog has now (#1008, #536): what a manual add says it saved,
 * the offer on the polish page (`/api/polishes/{id}/catalog-match`), the exact matches in the admin
 * review queue, and the batch job (`/api/shades-admin/private-matches/backfill`), against real Postgres.
 *
 * Three brand-new users, so the seeded users the other suites share are left alone (the suites run in
 * parallel): `owner` adds and answers, `other` tries the same on the owner's polish and must learn
 * nothing, `admin` runs the queue and the job. The job is only ever asked for one shade of this suite
 * (`afterShadeId` = its id - 1, `limit` 1), so it never touches anything else in the database.
 *
 * Runs against a live local Functions host started with AUTH_DEV_BYPASS=true (default
 * http://localhost:7071/api) and needs the host's Postgres (PG* / DATABASE_URL, missing values filled
 * from local.settings.json). It skips when either is missing, unless E2E_REQUIRE_HOST=true (CI's
 * "API E2E" job), where a missing requirement fails instead.
 *
 * Run: node --test tests/private-matches.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Distinct from the other suites' test brands so cleanups never collide.
const TEST_BRAND = `__TEST__PRIVATE__${RUN_ID}`;

async function api(route, { method = "GET", user, body } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: {
      ...(user ? { Authorization: `Bearer dev:${user}` } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, json, text };
}

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

const expectStatus = (res, status, label) => assert.equal(res.status, status, `${label} → ${res.status} ${res.text.slice(0, 200)}`);

test("private shades the catalog has now, end to end (#1008, #536)", async (t) => {
  try {
    await fetch(`${BASE}/config/flags`, { signal: AbortSignal.timeout(5000) });
  } catch (error) {
    return skipOrFail(t, `Functions host not reachable at ${BASE} (${error.cause?.code || error.name})`);
  }
  const { Client } = require("pg");
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    return skipOrFail(t, `Postgres not reachable (${error.code || error.message})`);
  }

  const users = [];
  const createUser = async (label, role = "user") => {
    const externalId = `e2e-private-${RUN_ID}-${label}`;
    const { rows } = await db.query(
      `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, $2) RETURNING user_id::text AS id`,
      [externalId, role]
    );
    await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [rows[0].id, externalId]);
    users.push(rows[0].id);
    return rows[0].id;
  };
  const row = async (sql, params) => (await db.query(sql, params)).rows[0];
  const shadeRow = async (id) => (await row(`SELECT to_jsonb(s) AS shade FROM shade s WHERE shade_id = $1`, [id])).shade;
  const itemOf = (user, shadeId) =>
    row(`SELECT to_jsonb(ui) AS item FROM user_inventory_item ui WHERE user_id = $1 AND shade_id = $2`, [user, shadeId]).then((r) => r?.item);
  const hold = async (user, shadeId, status = "owned", quantity = 1) =>
    (await row(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, $3, $4) RETURNING inventory_item_id::text AS id`,
      [user, shadeId, quantity, status]
    )).id;
  const catalogShade = async (name, { finishes = [], collection = null, brand = TEST_BRAND } = {}) => {
    const id = await createTestShade(db, { brand, name });
    await db.query(`UPDATE shade SET finishes = $2::text[], collection = $3, vendor_hex = '#112233' WHERE shade_id = $1`, [id, finishes, collection]);
    return id;
  };
  const addPrivate = async (user, name, extra = {}) => {
    const res = await api("/polishes", { method: "POST", user, body: { brand: TEST_BRAND, name, color: "Red", ...extra } });
    expectStatus(res, 201, `add ${name}`);
    assert.equal(res.json.saved.as, "private", name);
    return Number(res.json.id);
  };
  const nailPhoto = async (user, itemId) => {
    const image = await row(
      `INSERT INTO image_asset (owner_type, owner_id, storage_url) VALUES ('user', $1, $2) RETURNING image_id AS id`,
      [user, `https://example.invalid/${RUN_ID}/${itemId}.jpg`]
    );
    await db.query(`INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`, [itemId, image.id]);
  };
  const mani = async (user, shadeIds, wornOn) => {
    const { id } = await row(`INSERT INTO manicure (user_id, worn_on) VALUES ($1, $2) RETURNING manicure_id::text AS id`, [user, wornOn]);
    for (const shadeId of shadeIds) await db.query(`INSERT INTO manicure_polish (manicure_id, shade_id) VALUES ($1, $2)`, [id, shadeId]);
    return id;
  };
  const maniShades = async (id) =>
    (await db.query(`SELECT shade_id::int AS id FROM manicure_polish WHERE manicure_id = $1 ORDER BY shade_id`, [id])).rows.map((r) => r.id);
  const match = (id, user) => api(`/polishes/${id}/catalog-match`, { user });
  const answer = (id, user, body) => api(`/polishes/${id}/catalog-match`, { method: "POST", user, body });

  try {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const admin = await createUser("admin", "admin");
    const name = (label) => `${label} ${RUN_ID}`;

    await t.test("a manual add says what it saved, and never writes the catalog's polish", async () => {
      const listed = await catalogShade(name("Listed"), { finishes: ["creme"] });
      const before = await shadeRow(listed);
      const typed = { brand: TEST_BRAND.toLowerCase(), name: name("listed"), color: "Blue", vendorHex: "#0000FF", finishes: ["creme", "glitter"] };
      const first = await api("/polishes", { method: "POST", user: owner, body: typed });
      expectStatus(first, 201, "typed the catalog's name");
      assert.equal(first.json.id, String(listed));
      assert.deepEqual(first.json.saved, { as: "catalog", alreadyHeld: false });
      const again = await api("/polishes", { method: "POST", user: owner, body: { ...typed, shadeId: String(listed) } });
      assert.deepEqual(again.json.saved, { as: "catalog", alreadyHeld: true });
      assert.deepEqual(await shadeRow(listed), before, "the shared shade is untouched (#224)");

      const own = await api("/polishes", { method: "POST", user: owner, body: { ...typed, name: name("Lisded") } });
      assert.deepEqual(own.json.saved, { as: "private", alreadyHeld: false });
    });

    const mine = await addPrivate(owner, name("Later Red"), { finishes: ["creme"], notes: "three coats", rating: 4, quantity: 2 });
    const item = await itemOf(owner, mine);
    let listed;

    await t.test("the offer appears once the catalog has the polish, to its holder only", async () => {
      assert.deepEqual((await match(mine, owner)).json, { offer: null }, "nothing in the catalog yet");
      listed = await catalogShade(name("LATER RED!"), { finishes: ["creme"], collection: "Fall" });
      const { offer } = (await match(mine, owner)).json;
      assert.equal(offer.shadeId, String(listed));
      assert.deepEqual([offer.name, offer.finishes, offer.collection, offer.displayHex], [name("LATER RED!"), ["creme"], "Fall", "#112233"]);

      // To everyone else the owner's polish looks like one that does not exist.
      for (const user of [other, admin]) {
        const seen = await match(mine, user);
        const missing = await match(999999999, user);
        assert.deepEqual([seen.status, seen.json], [missing.status, missing.json]);
        assert.deepEqual(seen.json, { offer: null });
        for (const choice of ["accept", "decline"]) {
          const body = { answer: choice, catalogShadeId: String(listed) };
          const tried = await answer(mine, user, body);
          expectStatus(tried, 404, `${choice} for someone else's polish`);
          assert.deepEqual(tried.json, (await answer(999999999, user, body)).json);
        }
        assert.ok(!(await api(`/polishes?search=${encodeURIComponent(name("Later Red"))}`, { user })).text.includes(`"${mine}"`));
      }
      expectStatus(await match(mine), 401, "signed out");
      assert.deepEqual(await itemOf(owner, mine), item, "nothing moved");
      expectStatus(await answer(mine, owner, { answer: "accept" }), 400, "no catalog shade named");
      expectStatus(await answer(mine, owner, { answer: "maybe", catalogShadeId: String(listed) }), 400, "no such answer");
      expectStatus(await answer(mine, owner, { answer: "accept", catalogShadeId: "1" }), 409, "not the match");
    });

    await t.test("accepting moves only that user's row, manis, wears and barcode", async () => {
      // `other` holds the private polish too (as after an account merge), with a mani of their own.
      const otherItem = await hold(other, mine);
      const otherMani = await mani(other, [mine], "2026-10-01");
      await nailPhoto(owner, item.inventory_item_id);
      const maniId = await mani(owner, [mine], "2026-10-02");
      const bothMani = await mani(owner, [mine, listed], "2026-10-03");
      const gtin = `9${String(Date.now()).slice(-12)}`;
      for (const user of [owner, other]) {
        await db.query(`INSERT INTO user_shade_barcode (user_id, gtin, shade_id) VALUES ($1, $2, $3)`, [user, gtin, mine]);
      }
      const catalogBefore = await shadeRow(listed);

      const accepted = await answer(mine, owner, { answer: "accept", catalogShadeId: String(listed) });
      expectStatus(accepted, 200, "accept");
      assert.deepEqual(accepted.json, { answer: "accept", shadeId: String(listed) });

      const moved = await itemOf(owner, listed);
      assert.equal(moved.inventory_item_id, item.inventory_item_id, "the same row");
      assert.deepEqual([moved.notes, moved.rating, moved.quantity, moved.status], ["three coats", 4, 2, "owned"]);
      assert.equal(moved.wear_count, 2);
      assert.equal(await itemOf(owner, mine), undefined);
      assert.ok(await row(`SELECT 1 FROM inventory_nail_photo WHERE inventory_item_id = $1`, [moved.inventory_item_id]), "the nail photo stayed on the row");
      assert.deepEqual(await maniShades(maniId), [listed]);
      assert.deepEqual(await maniShades(bothMani), [listed], "listed once in a mani that had both");
      const barcodes = await db.query(`SELECT user_id::text AS "user", shade_id::int AS shade FROM user_shade_barcode WHERE gtin = $1`, [gtin]);
      assert.deepEqual(new Map(barcodes.rows.map((r) => [r.user, r.shade])), new Map([[owner, listed], [other, mine]]));

      assert.equal((await itemOf(other, mine)).inventory_item_id, Number(otherItem), "the other holder keeps theirs");
      assert.deepEqual(await maniShades(otherMani), [mine]);
      const left = await shadeRow(mine);
      assert.deepEqual([left.status, left.review_status, left.merged_into_shade_id], ["user_submitted", null, null], "left for the review queue");
      assert.deepEqual(await shadeRow(listed), catalogBefore, "the shared shade is untouched (#224)");

      // The last holder's answer retires it, as an admin merge would.
      expectStatus(await answer(mine, other, { answer: "accept", catalogShadeId: String(listed) }), 200, "the other holder accepts");
      const retired = await shadeRow(mine);
      assert.deepEqual([retired.status, retired.review_status, retired.merged_into_shade_id], ["user_submitted", "merged", listed]);
      expectStatus(await api(`/polishes/${mine}`, { user: owner }), 404, "the retired polish");
      // The same name typed again is the catalog's polish now.
      const again = await api("/polishes", { method: "POST", user: owner, body: { brand: TEST_BRAND, name: name("Later Red"), color: "Red", finishes: ["creme"], quantity: 2 } });
      assert.deepEqual([again.json.id, again.json.saved], [String(listed), { as: "catalog", alreadyHeld: true }]);
    });

    await t.test("no offer, and a refusal in plain words, when the catalog's polish is on the list too", async () => {
      const own = await addPrivate(owner, name("Both"));
      const catalog = await catalogShade(name("Both"));
      await hold(owner, catalog, "wishlist", 0);
      assert.deepEqual((await match(own, owner)).json, { offer: null });
      const refused = await answer(own, owner, { answer: "accept", catalogShadeId: String(catalog) });
      expectStatus(refused, 409, "accept with both");
      assert.equal(refused.json.code, "already_have_catalog_polish");
      assert.match(refused.json.error, /already have/);
      assert.ok(await itemOf(owner, own));
    });

    await t.test("a No is remembered", async () => {
      const own = await addPrivate(owner, name("Declined"));
      const catalog = await catalogShade(name("Declined"));
      assert.ok((await match(own, owner)).json.offer);
      expectStatus(await answer(own, owner, { answer: "decline", catalogShadeId: String(catalog) }), 200, "decline");
      assert.deepEqual((await match(own, owner)).json, { offer: null });
      assert.ok(await itemOf(owner, own), "still theirs");
    });

    await t.test("two catalog polishes of one name are no match", async () => {
      const own = await addPrivate(owner, name("Twin"), { finishes: ["matte"] });
      await catalogShade(name("Twin"), { finishes: ["creme"] });
      await db.query(
        `INSERT INTO shade (brand_id, shade_name_canonical, finish, status) SELECT brand_id, $2, 'glitter', 'active' FROM brand WHERE name_canonical = $1`,
        [TEST_BRAND, name("Twin")]
      );
      assert.deepEqual((await match(own, owner)).json, { offer: null });
    });

    await t.test("the review queue lists exact matches first, for admins only", async () => {
      const queue = (user) => api(`/shades-admin/review?q=${encodeURIComponent(TEST_BRAND)}&candidates=0`, { user });
      expectStatus(await queue(owner), 403, "a user");
      const { items } = (await queue(admin)).json;
      const flags = items.map((entry) => entry.exactMatch !== null);
      assert.ok(flags.includes(true) && flags.includes(false), JSON.stringify(flags));
      assert.deepEqual(flags, [...flags].sort((a, b) => Number(b) - Number(a)), "exact matches first");
      const byName = new Map(items.map((entry) => [entry.name, entry.exactMatch]));
      assert.equal(byName.get(name("Twin")), null);
      assert.equal(byName.get(name("Lisded")), null);
      assert.deepEqual(byName.get(name("Declined")).differences, ["holder_declined"]);
      assert.deepEqual(byName.get(name("Both")).differences, []);
    });

    await t.test("the batch job: admins only, a dry run changes nothing, doubts are skipped", async () => {
      const run = (shadeId, body = {}, user = admin) =>
        api("/shades-admin/private-matches/backfill", { method: "POST", user, body: { afterShadeId: shadeId - 1, limit: 1, ...body } });
      const own = await addPrivate(owner, name("Job"), { finishes: ["creme"], quantity: 3 });
      const catalog = await catalogShade(name("Job"), { finishes: ["creme", "shimmer"] });
      await hold(owner, catalog, "wishlist", 0);

      expectStatus(await run(own, { dryRun: false }, owner), 403, "a user");
      expectStatus(await run(own, { dryrun: false }), 400, "a mistyped field");
      expectStatus(await run(own, { limit: 0 }), 400, "limit 0");

      const snapshot = async () => ({
        shades: await Promise.all([own, catalog].map(shadeRow)),
        items: await Promise.all([own, catalog].map((id) => itemOf(owner, id))),
        audits: (await row(`SELECT count(*)::int AS n FROM admin_audit_event WHERE actor_user_id = $1`, [admin])).n,
      });
      const before = await snapshot();
      const dry = await run(own);
      expectStatus(dry, 200, "dry run by default");
      assert.deepEqual(await snapshot(), before, "a dry run changes nothing");
      assert.deepEqual([dry.json.dryRun, dry.json.scanned, dry.json.merged, dry.json.inventoryRowsCombined], [true, 1, 1, 1]);
      assert.equal(dry.json.nextAfterShadeId, own);

      const applied = await run(own, { dryRun: false });
      expectStatus(applied, 200, "apply");
      assert.deepEqual({ ...applied.json, dryRun: true }, dry.json, "the dry run said exactly this");
      const kept = await itemOf(owner, catalog);
      assert.deepEqual([kept.status, kept.quantity], ["owned", 3], "the wishlist row adds no bottle");
      assert.equal((await shadeRow(own)).merged_into_shade_id, catalog);
      const audit = await row(`SELECT action, changes FROM admin_audit_event WHERE actor_user_id = $1`, [admin]);
      assert.deepEqual([audit.action, audit.changes.sourceShadeId, audit.changes.targetShadeId], ["shade.catalog_merge", own, catalog]);

      const reasonsFor = async (label, { mine: typed = {}, listed: known = {}, prepare } = {}) => {
        const id = await addPrivate(owner, name(label), typed);
        const target = await catalogShade(name(label), known);
        await prepare?.(id, target);
        const { json } = await run(id, { dryRun: false });
        assert.equal(json.merged, 0, label);
        assert.equal((await shadeRow(id)).merged_into_shade_id, null, label);
        return json.skipped[0].reasons;
      };
      assert.deepEqual(await reasonsFor("Finish", { mine: { finishes: ["matte"] }, listed: { finishes: ["creme"] } }), ["finish"]);
      assert.deepEqual(await reasonsFor("Collection", { mine: { collection: "Spring" }, listed: { collection: "Fall" } }), ["collection"]);
      const alias = (id, code) => db.query(`INSERT INTO shade_alias (shade_id, alias) VALUES ($1, $2)`, [id, code]);
      assert.deepEqual(
        await reasonsFor("Code", { prepare: async (id, target) => { await alias(id, "NLN25"); await alias(target, "ISLN25"); } }),
        ["vendor_code"]
      );
      assert.deepEqual(
        await reasonsFor("Photos", {
          prepare: async (id, target) => {
            await nailPhoto(owner, (await itemOf(owner, id)).inventory_item_id);
            await nailPhoto(owner, await hold(owner, target));
          },
        }),
        ["nail_photos_on_both"]
      );
      const declined = await row(`SELECT shade_id::int AS id FROM shade WHERE shade_name_canonical = $1 AND status = 'user_submitted'`, [name("Declined")]);
      assert.deepEqual((await run(declined.id, { dryRun: false })).json.skipped[0].reasons, ["holder_declined"]);
      const twin = await row(`SELECT shade_id::int AS id FROM shade WHERE shade_name_canonical = $1 AND status = 'user_submitted'`, [name("Twin")]);
      const several = (await run(twin.id, { dryRun: false })).json.skipped[0];
      assert.deepEqual([several.reasons, several.candidateShadeIds.length], [["several_matches"], 2]);
    });

    await t.test("a private polish on the user's own spelling of the brand still finds the catalog's", async () => {
      const lower = await createTestShade(db, { brand: TEST_BRAND.toLowerCase(), name: name("Spelled"), status: "user_submitted", createdByUserId: owner });
      await hold(owner, lower);
      const catalog = await catalogShade(name("Spelled"));
      assert.equal((await match(lower, owner)).json.offer?.shadeId, String(catalog));
    });
  } finally {
    const cleanup = async () => {
      const brands = [TEST_BRAND, TEST_BRAND.toLowerCase()];
      const { rows } = await db.query(
        `SELECT s.shade_id AS id FROM shade s JOIN brand b USING (brand_id) WHERE b.name_canonical = ANY($1::text[])`,
        [brands]
      );
      const shades = rows.map((r) => r.id);
      await db.query(`DELETE FROM manicure WHERE user_id = ANY($1::bigint[])`, [users]);
      await db.query(`DELETE FROM image_asset WHERE owner_type = 'user' AND owner_id = ANY($1::bigint[])`, [users]);
      await db.query(`DELETE FROM admin_audit_event WHERE actor_user_id = ANY($1::bigint[])`, [users]);
      await db.query(`DELETE FROM shade_alias WHERE shade_id = ANY($1::bigint[])`, [shades]);
      await db.query(`UPDATE shade SET merged_into_shade_id = NULL WHERE shade_id = ANY($1::bigint[])`, [shades]);
      await deleteTestShades(db, shades);
      await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [users]);
      await db.query(`DELETE FROM brand WHERE name_canonical = ANY($1::text[])`, [brands]);
    };
    await cleanup().catch((error) => console.error(`cleanup: ${error.message}`));
    await db.end();
  }
});
