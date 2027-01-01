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
 * http://localhost:7071/api) and needs the host's Postgres (named in PGDATABASE or
 * DATABASE_URL). It skips when either is missing, unless E2E_REQUIRE_HOST=true (CI's
 * "API E2E" job), where a missing requirement fails instead.
 *
 * Run: node --test tests/private-matches.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { LOOK_MOODS, LOOK_OCCASIONS, savedLookKey, validateSavedLookInput } = require("swatchwatch-shared");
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
  const look = async (user, name, shadeIds) => {
    const steps = shadeIds.map((shadeId, i) => ({
      role: i === 0 ? "base" : "topper", label: `Step ${i + 1}`, hex: "#C4113C", source: "owned", shadeId: String(shadeId), brand: "Mine", name: "Typed",
    }));
    const vibe = { occasion: LOOK_OCCASIONS[0], mood: LOOK_MOODS[0], finish: null, ownedOnly: false };
    const res = await api("/looks", { method: "POST", user, body: { id: savedLookKey(name, steps), templateId: name, name, vibe, steps } });
    expectStatus(res, 201, `save look ${name}`);
    return res.json.id;
  };
  const looksOf = async (user) => (await api("/looks", { user })).json.looks;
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

    await t.test("a wishlist or archived polish added again without a number is one bottle, never none", async () => {
      for (const status of ["wishlist", "archived"]) {
        const shade = await catalogShade(name(`Again ${status}`));
        await hold(owner, shade, status, 0);
        const byName = { brand: TEST_BRAND, name: name(`Again ${status}`), color: "Red", status: "owned" };
        const added = await api("/polishes", { method: "POST", user: owner, body: byName });
        assert.deepEqual([added.json.id, added.json.status, added.json.quantity], [String(shade), "owned", 1], status);
        assert.deepEqual(added.json.saved, { as: "catalog", alreadyHeld: true, movedFrom: status });
        // Once owned, saving it again keeps the count, and a number given is the number.
        await db.query(`UPDATE user_inventory_item SET quantity = 3 WHERE user_id = $1 AND shade_id = $2`, [owner, shade]);
        const again = await api("/polishes", { method: "POST", user: owner, body: { shadeId: String(shade), status: "owned" } });
        assert.equal(again.json.quantity, 3);
        assert.deepEqual(again.json.saved, { as: "catalog", alreadyHeld: true }, "it stayed where it was");
        const wished = await api(`/polishes/${shade}`, { method: "PUT", user: owner, body: { status: "wishlist" } });
        assert.equal(wished.json.quantity, 3, "leaving the collection changes no count");
      }
    });

    await t.test("the answer says from where a polish moved, and only when it did (#1041)", async () => {
      const shade = await catalogShade(name("Moving"));
      const typed = { brand: TEST_BRAND, name: name("Moving"), color: "Red" };
      const create = async (body) => (await api("/polishes", { method: "POST", user: owner, body })).json;
      // The add form sends the number in its box: an archived polish does not come back with its old count.
      for (const [from, count, expected] of [["wishlist", 1, 1], ["archived", 3, 1], ["destash", 2, 2]]) {
        await hold(owner, shade, from, count);
        const moved = await create({ ...typed, status: "owned", quantity: 1 });
        assert.deepEqual([moved.status, moved.quantity], ["owned", expected], from);
        assert.deepEqual(moved.saved, { as: "catalog", alreadyHeld: true, movedFrom: from }, from);
        await db.query(`DELETE FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [owner, shade]);
      }
      await hold(owner, shade, "owned", 3);
      const stayed = await create({ ...typed, status: "archived", quantity: 1 });
      assert.deepEqual([stayed.status, stayed.quantity, stayed.saved], ["owned", 3, { as: "catalog", alreadyHeld: true }]);
      const picked = await create({ shadeId: String(shade), status: "wishlist" });
      assert.deepEqual([picked.status, picked.saved.movedFrom], ["wishlist", "owned"]);
      // Another user's list says nothing about where this one's polish was.
      const theirs = (await api("/polishes", { method: "POST", user: other, body: { ...typed, status: "owned" } })).json;
      assert.deepEqual(theirs.saved, { as: "catalog", alreadyHeld: false });
    });

    await t.test("an import's review says which bottles the user has, never another user's (#1041)", async () => {
      const shade = await catalogShade(name("Sheet Count"));
      await hold(owner, shade, "owned", 3);
      await hold(other, shade, "destash", 7);
      const csv = `Brand,Shade Name,Quantity\n${TEST_BRAND},${name("Sheet Count")},1\n`;
      const heldIn = (session) => session.rows[0].candidates.find((c) => c.shadeId === String(shade))?.held;
      const upload = async (user) => (await api("/polish-imports", { method: "POST", user, body: { csv, fileName: "mine.csv" } })).json;
      const mine = await upload(owner);
      assert.deepEqual(heldIn(mine), { status: "owned", quantity: 3 });
      assert.deepEqual(heldIn(await upload(other)), { status: "destash", quantity: 7 });
      assert.equal(heldIn(await upload(admin)), null);
      assert.equal((await itemOf(owner, shade)).quantity, 3, "nothing is written by the review");

      // A bottle added while the review was open: the result says what was replaced, not what was read then.
      await db.query(`UPDATE user_inventory_item SET quantity = 4 WHERE user_id = $1 AND shade_id = $2`, [owner, shade]);
      assert.deepEqual(heldIn((await api(`/polish-imports/${mine.id}`, { user: owner })).json), { status: "owned", quantity: 4 }, "read again");
      const done = await api(`/polish-imports/${mine.id}/commit`, { method: "POST", user: owner, body: { decisions: [] } });
      assert.equal(done.json.session.rows[0].outcome, "updated");
      assert.deepEqual(heldIn(done.json.session), { status: "owned", quantity: 4 });
      assert.equal((await itemOf(owner, shade)).quantity, 1, "the sheet sets the count, as before");
    });

    await t.test("a review says what New private shade would do to a polish that is there already (#1041)", async () => {
      // `finish` too: the write goes by it, not by the list of finishes.
      const listed = await catalogShade(name("Same Name"), { finishes: ["creme"] });
      await db.query(`UPDATE shade SET finish = 'creme' WHERE shade_id = $1`, [listed]);
      await hold(owner, listed, "owned", 3);
      const csv = `Brand,Shade Name,Finish,Quantity\n${TEST_BRAND},${name("Same Name")},creme,1\n${TEST_BRAND},${name("Nobody Has It")},creme,1\n`;
      const upload = async (user) => (await api("/polish-imports", { method: "POST", user, body: { csv, fileName: "new.csv" } })).json;
      const mine = await upload(owner);
      assert.deepEqual(mine.rows.map((r) => r.createTarget), [{ shadeId: String(listed), held: { status: "owned", quantity: 3 } }, null]);
      assert.deepEqual((await upload(other)).rows[0].createTarget, { shadeId: String(listed), held: null }, "nothing of another user's");

      await db.query(`UPDATE user_inventory_item SET quantity = 4 WHERE user_id = $1 AND shade_id = $2`, [owner, listed]);
      const again = (await api(`/polish-imports/${mine.id}`, { user: owner })).json;
      assert.equal(again.rows[0].createTarget.held.quantity, 4, "read again");
      const decisions = mine.rows.map(({ rowNumber }) => ({ rowNumber, action: "create" }));
      const { session } = (await api(`/polish-imports/${mine.id}/commit`, { method: "POST", user: owner, body: { decisions } })).json;
      assert.deepEqual(session.rows.map((r) => r.outcome), ["updated", "created"]);
      assert.equal(session.rows[0].shadeId, String(listed), "the write ended where the review said");
      assert.deepEqual(session.rows[0].createTarget, { shadeId: String(listed), held: { status: "owned", quantity: 4 } }, "with the count it replaced");
      assert.equal((await itemOf(owner, listed)).quantity, 1);

      // A private polish of another user is never named, and a new shade is made beside it.
      const hidden = await addPrivate(other, name("Hidden Name"), { finishes: ["creme"], finish: "creme" });
      const secret = `Brand,Shade Name,Finish,Quantity\n${TEST_BRAND},${name("Hidden Name")},creme,1\n`;
      const seen = async (user) => (await api("/polish-imports", { method: "POST", user, body: { csv: secret } })).json.rows[0].createTarget;
      assert.equal(await seen(owner), null);
      assert.equal((await seen(other)).shadeId, String(hidden));
    });

    await t.test("suggestions, dupe lists and hints never hold another user's private polish (#1041)", async () => {
      // The same color and finish for all: only access keeps them apart.
      const own = async (user, label) =>
        (await api("/polishes", { method: "POST", user, body: { brand: TEST_BRAND, name: name(label), color: "Teal", vendorHex: "#17605A", finishes: ["creme"], status: "owned" } })).json;
      const hidden = await own(other, "Hidden Teal");
      const mine = await own(owner, "My Teal");
      const listed = await catalogShade(name("Listed Teal"), { finishes: ["creme"] });
      await db.query(`UPDATE shade SET vendor_hex = '#17605A' WHERE shade_id = $1`, [listed]);
      for (const [user, theirs] of [[owner, mine.id], [other, hidden.id]]) {
        const { json } = await api(`/polishes/${listed}/dupes?limit=20`, { user });
        assert.deepEqual([json.dupes.map((d) => [d.shadeId, d.grade]), json.dupeCount, json.highCount], [[[theirs, "high"]], 1, 1]);
        const { json: hints } = await api("/polishes/dupes", { method: "POST", user, body: { shadeIds: [String(listed), hidden.id] } });
        assert.equal(hints.results[String(listed)].best.shadeId, theirs);
        assert.equal(hidden.id in hints.results, user === other, "a polish they cannot see is not answered");
      }
      expectStatus(await api(`/polishes/${hidden.id}/dupes`, { user: owner }), 404, "another user's private polish");
      const search = encodeURIComponent(name("Hidden Teal"));
      assert.equal((await api(`/polishes?scope=catalog&search=${search}`, { user: owner })).json.total, 0);
      const suggested = (await api(`/catalog/search?q=${search}&limit=50`, { user: owner })).json.results;
      assert.ok(!suggested.some((result) => result.shadeId === hidden.id));
    });

    await t.test("one more bottle is added to the count of that moment", async () => {
      const shade = await catalogShade(name("Bottles"));
      const add = (body) => api("/polishes", { method: "POST", user: owner, body: { shadeId: String(shade), status: "owned", ...body } });
      assert.equal((await add({ addBottle: true })).json.quantity, 1, "a new row has its one bottle");
      const together = await Promise.all([1, 2, 3].map(() => add({ addBottle: true })));
      assert.ok(together.every((res) => res.status === 201 && res.json.saved.alreadyHeld));
      assert.equal((await itemOf(owner, shade)).quantity, 4, "three at once are three more");
      expectStatus(await add({ addBottle: true, quantity: 2 }), 400, "both");
      expectStatus(await add({ addBottle: "yes" }), 400, "not a yes or no");
      await api(`/polishes/${shade}`, { method: "PUT", user: owner, body: { addBottle: true } });
      assert.equal((await itemOf(owner, shade)).quantity, 4, "an edit does not know it");
    });

    await t.test("creating a polish the user has never lowers how many bottles there are (#1017, #966)", async () => {
      const shadeName = name("Three Bottles");
      const shade = await catalogShade(shadeName);
      const edit = (body) => api(`/polishes/${shade}`, { method: "PUT", user: owner, body });
      const create = (body) => api("/polishes", { method: "POST", user: owner, body });
      const { json: listed } = await api(`/polishes/${shade}`, { user: owner });
      // As the create card of Rapid Add and the add form send it: by name, or by the id of a suggestion.
      const byName = { brand: listed.brand, name: shadeName, color: "red" };
      const byId = { shadeId: String(shade) };
      assert.equal((await edit({ status: "owned", quantity: 3 })).json.quantity, 3);
      for (const quantity of [1, 0, 9]) {
        const res = await create({ ...byId, status: "owned", quantity, notes: `n${quantity}` });
        expectStatus(res, 201, "create");
        const saved = res.json;
        assert.deepEqual([saved.id, saved.quantity, saved.notes, saved.saved], [String(shade), 3, `n${quantity}`, { as: "catalog", alreadyHeld: true }]);
      }
      // Named again, an owned polish is another bottle in the hand (#966): the number typed is added, what is
      // written on it stays, and the same add sent again after a lost answer adds nothing.
      let before = 3;
      for (const [body, count] of [[{ quantity: 1 }, 4], [{ quantity: 0 }, 4], [{}, 5], [{ quantity: 1, retry: true }, 5], [{ addBottle: true }, 6], [{ addBottle: true, retry: true }, 6]]) {
        const { json } = await create({ ...byName, status: "owned", notes: "typed again", ...body });
        assert.deepEqual([json.id, json.quantity, json.notes], [String(shade), count, "n9"], JSON.stringify(body));
        // Said only when a bottle was added.
        assert.deepEqual(json.saved, { as: "catalog", alreadyHeld: true, ...(count > before ? { anotherBottle: true } : {}) }, JSON.stringify(body));
        before = count;
      }
      assert.equal((await edit({ quantity: 1 })).json.quantity, 1, "an edit says how many there are");

      // Destash bottles are bottles too, also when the create takes them back into the collection.
      const destash = () => edit({ status: "destash", quantity: 3 });
      for (const [body, count] of [[{ quantity: 1 }, 3], [{}, 3], [{ addBottle: true }, 4]]) {
        await destash();
        const { json } = await create({ ...byName, status: "owned", ...body });
        assert.deepEqual([json.status, json.quantity], ["owned", count], JSON.stringify(body));
      }

      // A count of zero is a count too, until the polish moves to where bottles are.
      await edit({ status: "owned", quantity: 0 });
      assert.equal((await create({ ...byId, status: "owned" })).json.quantity, 0);
      await edit({ status: "destash", quantity: 0 });
      assert.equal((await create({ ...byId, status: "owned" })).json.quantity, 1);

      // One more bottle, or the first: a wishlist or archived row can keep an old count, and holds none.
      for (const [status, stored, count] of [["wishlist", 2, 1], ["archived", 2, 1], ["owned", 3, 4], ["destash", 3, 4]]) {
        await edit({ status, quantity: stored });
        const { json } = await create({ ...byId, status: "owned", addBottle: true });
        assert.deepEqual([json.status, json.quantity], ["owned", count], status);
      }

      // No bottles held: the count sent is the count of the new bottles.
      for (const status of ["wishlist", "archived"]) {
        await edit({ status, quantity: 0 });
        const { json } = await create({ ...byId, status: "owned", quantity: 2 });
        assert.deepEqual([json.status, json.quantity], ["owned", 2], status);
      }
    });

    await t.test("?scope=catalog is the shared catalog only, and so is its total", async () => {
      const word = `Scoped${RUN_ID.replace(/\W/g, "")}`;
      await catalogShade(`${word} Listed`);
      for (let i = 0; i < 3; i += 1) await addPrivate(owner, `${word} Aaa ${i}`);
      const tool = await catalogShade(`${word} Aaa File`);
      await db.query(`UPDATE shade SET product_category = 'accessory' WHERE shade_id = $1`, [tool]);
      await hold(owner, tool);
      const list = async (extra) => (await api(`/polishes?search=${word}&sortBy=name&sortOrder=asc&pageSize=2${extra}`, { user: owner })).json;
      assert.equal((await list("")).total, 5);
      const scoped = await list("&scope=catalog");
      assert.deepEqual([scoped.total, scoped.polishes.map((p) => p.name)], [1, [`${word} Listed`]]);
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
      // Three looks of the owner: one with the private polish, one that is the same look with the catalog's
      // already, and one of another user, which stays as it is.
      const looks = [await look(owner, "e2e-solo", [mine]), await look(owner, "e2e-pair", [mine]), await look(owner, "e2e-pair", [listed])];
      const share = await api("/look-share", { method: "POST", user: owner, body: { lookKey: looks[0] } });
      if (process.env.E2E_REQUIRE_HOST === "true") assert.ok(share.json?.token, `share the look → ${share.text.slice(0, 200)}`);
      const othersLook = await look(other, "e2e-solo", [mine]);
      // Manis logged from a saved look, and from one that was never saved.
      const wear = async (user, key, wornOn) => {
        const res = await api("/manicures", { method: "POST", user, body: { wornOn, polishes: [{ shadeId: mine }], look: { key, name: "Date night" } } });
        expectStatus(res, 201, `wear ${key}`);
        assert.equal(res.json.look.key, key);
        return res.json.id;
      };
      const wornSolo = await wear(owner, looks[0], "2026-10-04");
      const wornUnsaved = await wear(owner, `e2e-unsaved:-,${mine}`, "2026-10-05");
      const othersWear = await wear(other, othersLook, "2026-10-06");

      const accepted = await answer(mine, owner, { answer: "accept", catalogShadeId: String(listed) });
      expectStatus(accepted, 200, "accept");
      assert.deepEqual(accepted.json, { answer: "accept", shadeId: String(listed) });

      const moved = await itemOf(owner, listed);
      assert.equal(moved.inventory_item_id, item.inventory_item_id, "the same row");
      assert.deepEqual([moved.notes, moved.rating, moved.quantity, moved.status], ["three coats", 4, 2, "owned"]);
      assert.equal(moved.wear_count, 4);
      assert.equal(await itemOf(owner, mine), undefined);
      const after = await looksOf(owner);
      assert.deepEqual(new Set(after.map((l) => l.id)), new Set([`e2e-solo:${listed}`, `e2e-pair:${listed}`]), "one look per combination");
      for (const saved of after) assert.ok(validateSavedLookInput(saved).ok, "the web app keeps only looks whose key fits");
      const solo = after.find((l) => l.templateId === "e2e-solo");
      assert.deepEqual([solo.steps[0].shadeId, solo.steps[0].name], [String(listed), name("LATER RED!")]);
      assert.deepEqual((await looksOf(other)).map((l) => l.id), [othersLook], "another user's look is not touched");
      // The manis follow, so the look still knows its wears and an edit does not take the look off the mani.
      assert.deepEqual(solo.worn, { count: 1, lastOn: "2026-10-04" });
      assert.deepEqual((await looksOf(other))[0].worn, { count: 1, lastOn: "2026-10-06" });
      assert.equal((await api(`/manicures/${othersWear}`, { user: other })).json.look.key, othersLook);
      for (const [id, key] of [[wornSolo, `e2e-solo:${listed}`], [wornUnsaved, `e2e-unsaved:-,${listed}`]]) {
        const edited = await api(`/manicures/${id}`, { method: "PATCH", user: owner, body: { notes: "went well", polishes: [{ shadeId: String(listed) }] } });
        assert.deepEqual([edited.status, edited.json.look], [200, { key, name: "Date night" }]);
      }
      if (share.json?.token) {
        const opened = await api("/shared-look", { method: "POST", body: { token: share.json.token } });
        expectStatus(opened, 200, "the share link still works");
        assert.equal(opened.json.steps[0].name, name("LATER RED!"), "and names the catalog's polish");
      }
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

      // The answer was lost and the user presses again: done is done.
      const repeat = await answer(mine, owner, { answer: "accept", catalogShadeId: String(listed) });
      assert.deepEqual([repeat.status, repeat.json], [200, { answer: "accept", shadeId: String(listed) }]);

      // The last holder's answer retires it, as an admin merge would.
      expectStatus(await answer(mine, other, { answer: "accept", catalogShadeId: String(listed) }), 200, "the other holder accepts");
      const retired = await shadeRow(mine);
      assert.deepEqual([retired.status, retired.review_status, retired.merged_into_shade_id], ["user_submitted", "merged", listed]);
      expectStatus(await api(`/polishes/${mine}`, { user: owner }), 404, "the retired polish");
      // The same name typed again is the catalog's polish now.
      const again = await api("/polishes", { method: "POST", user: owner, body: { brand: TEST_BRAND, name: name("Later Red"), color: "Red", finishes: ["creme"], quantity: 2 } });
      assert.deepEqual([again.json.id, again.json.saved], [String(listed), { as: "catalog", alreadyHeld: true, anotherBottle: true }]);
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

      // The catalog's polish of that name is another one now: a new question. An answer about the old one is
      // out of date, which is not the same as the polish being gone.
      await db.query(`UPDATE shade SET status = 'excluded' WHERE shade_id = $1`, [catalog]);
      const late = await answer(own, owner, { answer: "decline", catalogShadeId: String(catalog) });
      assert.deepEqual([late.status, late.json.code], [409, "match_changed"]);
      const other2 = await db.query(
        `INSERT INTO shade (brand_id, shade_name_canonical, finish, status) SELECT brand_id, $2, 'creme', 'active' FROM brand WHERE name_canonical = $1
         RETURNING shade_id::text AS id`,
        [TEST_BRAND, name("Declined")]
      );
      assert.equal((await match(own, owner)).json.offer.shadeId, other2.rows[0].id);
      await db.query(`UPDATE shade SET status = 'excluded' WHERE shade_id = $1`, [other2.rows[0].id]);
      await db.query(`UPDATE shade SET status = 'active' WHERE shade_id = $1`, [catalog]);
      assert.deepEqual((await match(own, owner)).json, { offer: null }, "still No to the first");
    });

    await t.test("two accepts at once both succeed and move it once", async () => {
      for (let round = 0; round < 5; round += 1) {
        const own = await addPrivate(owner, name(`Double ${round}`));
        const catalog = await catalogShade(name(`Double ${round}`));
        const answers = await Promise.all(
          Array.from({ length: 4 }, () => answer(own, owner, { answer: "accept", catalogShadeId: String(catalog) }))
        );
        assert.deepEqual(answers.map((res) => [res.status, res.json.shadeId]), Array(4).fill([200, String(catalog)]));
        assert.equal((await itemOf(owner, catalog)).quantity, 1);
        assert.equal((await shadeRow(own)).merged_into_shade_id, catalog);
      }
    });

    await t.test("an admin's rejection stays on record when its last holder takes the catalog's polish", async () => {
      const own = await addPrivate(owner, name("Rejected"));
      expectStatus(await api(`/shades-admin/review/${own}/reject`, { method: "POST", user: admin, body: { note: "not a polish" } }), 200, "reject");
      const catalog = await catalogShade(name("Rejected"));
      const before = await shadeRow(own);
      expectStatus(await answer(own, owner, { answer: "accept", catalogShadeId: String(catalog) }), 200, "accept");
      assert.ok(await itemOf(owner, catalog));
      assert.deepEqual(await shadeRow(own), before);
      assert.equal(before.review_note, "not a polish");
    });

    await t.test("an admin cannot merge past a No without saying so, and the merge is on record", async () => {
      const own = await addPrivate(owner, name("Asked"));
      const catalog = await catalogShade(name("Asked!"));
      const elsewhere = await catalogShade(name("Asked Elsewhere"));
      await answer(own, owner, { answer: "decline", catalogShadeId: String(catalog) });
      const merge = (id, body) => api(`/shades-admin/review/${id}/merge`, { method: "POST", user: admin, body });
      const refused = await merge(own, { targetShadeId: catalog });
      assert.deepEqual([refused.status, refused.json.code, refused.json.differences], [409, "unseen_differences", ["holder_declined"]]);
      assert.ok(await itemOf(owner, own), "nothing moved");
      for (const acknowledgedDifferences of ["holder_declined", ["declined"], [1]]) {
        expectStatus(await merge(own, { targetShadeId: catalog, acknowledgedDifferences }), 400, "a mistyped acknowledgement");
      }
      expectStatus(await merge(own, { targetShadeId: catalog, acknowledgedDifferences: ["finish"] }), 409, "another difference was seen");
      const done = await merge(own, { targetShadeId: catalog, acknowledgedDifferences: ["holder_declined"] });
      expectStatus(done, 200, "seen");
      assert.equal(done.json.copiedAliasRows, 0, "an exact match adds no alias");
      const audit = await row(`SELECT action, changes FROM admin_audit_event WHERE actor_user_id = $1 ORDER BY created_at DESC LIMIT 1`, [admin]);
      assert.equal(audit.action, "shade.catalog_merge");
      assert.deepEqual(
        [audit.changes.reason, audit.changes.sourceShadeId, audit.changes.targetShadeId, audit.changes.differences],
        ["review_queue", own, catalog, ["holder_declined"]]
      );

      // The queue was read before the owner corrected the color: the merge looks again.
      const recolored = await addPrivate(owner, name("Recolored"), { vendorHex: "#112233" });
      const listedColor = await catalogShade(name("Recolored"));
      const shown = (await api(`/shades-admin/review?q=${encodeURIComponent(name("Recolored"))}&candidates=0`, { user: admin })).json.items[0];
      assert.deepEqual(shown.exactMatch.differences, [], "nothing to ask when the queue was read");
      expectStatus(await api(`/polishes/${recolored}`, { method: "PUT", user: owner, body: { vendorHex: "#F5F0EB" } }), 200, "recolor");
      const stale = await merge(recolored, { targetShadeId: listedColor });
      assert.deepEqual([stale.status, stale.json.differences], [409, ["color_differs"]]);
      assert.ok(await itemOf(owner, recolored), "nothing moved");
      expectStatus(await merge(recolored, { targetShadeId: listedColor, acknowledgedDifferences: ["color_differs"] }), 200, "seen");

      // The exact match combines rows as the batch job does; any other target as before.
      const exact = await addPrivate(owner, name("Counted"), { quantity: 2 });
      const listedToo = await catalogShade(name("Counted"));
      await hold(owner, listedToo, "wishlist", 1);
      expectStatus(await merge(exact, { targetShadeId: listedToo }), 200, "exact match");
      assert.equal((await itemOf(owner, listedToo)).quantity, 2, "the wishlist row adds no bottle");
      const typo = await addPrivate(owner, name("Askd Elsewhere"));
      // A merge takes the looks along too, saved and worn.
      const mergedLook = await look(owner, "e2e-merged", [typo]);
      const mergedMani = await api("/manicures", {
        method: "POST", user: owner, body: { wornOn: "2026-10-07", polishes: [{ shadeId: typo }], look: { key: mergedLook, name: "Gala" } },
      });
      expectStatus(mergedMani, 201, "wear the look");
      const aliased = await merge(typo, { targetShadeId: elsewhere });
      assert.equal(aliased.json.copiedAliasRows, 1, "another spelling is kept as an alias");
      const followed = (await looksOf(owner)).find((l) => l.templateId === "e2e-merged");
      assert.deepEqual([followed.id, followed.steps[0].name, followed.worn], [`e2e-merged:${elsewhere}`, name("Asked Elsewhere"), { count: 1, lastOn: "2026-10-07" }]);
      const kept = await api(`/manicures/${mergedMani.json.id}`, { method: "PATCH", user: owner, body: { polishes: [{ shadeId: String(elsewhere) }] } });
      assert.deepEqual(kept.json.look, { key: followed.id, name: "Gala" });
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
      const audit = await row(`SELECT action, changes FROM admin_audit_event WHERE actor_user_id = $1 ORDER BY created_at DESC LIMIT 1`, [admin]);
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
        await reasonsFor("Color", { mine: { vendorHex: "#F5F0EB" } }),
        ["color_differs"]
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
