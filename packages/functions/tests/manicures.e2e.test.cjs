/**
 * End-to-end test of the mani log and the private photos (#990, #326): `/api/manicures`,
 * `/api/manicures/{id}/photo` and `/api/inventory/{id}/nail-photo`, against real Postgres and real
 * blob storage (Azurite).
 *
 * Two brand-new users, so the seeded users the other suites share are left alone (the suites run in
 * parallel): `owner` logs, edits and deletes; `other` tries everything on the owner's data and must get
 * 404, or 403 for the bytes of a photo.
 *
 * Runs against a live local Functions host started with AUTH_DEV_BYPASS=true (default
 * http://localhost:7071/api) with AZURE_STORAGE_CONNECTION set, and needs the host's Postgres (PG* /
 * DATABASE_URL, missing values filled from local.settings.json) to create the users and shades. It skips
 * when the host, the database or the blob storage is missing, unless E2E_REQUIRE_HOST=true (CI's
 * "API E2E" job), where a missing requirement fails instead.
 *
 * Run: node --test tests/manicures.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Distinct from the other suites' test brands so cleanups never collide.
const TEST_BRAND = "__TEST__MANI__";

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
  const bytes = Buffer.from(await res.arrayBuffer());
  let json = null;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    json = null;
  }
  return { status: res.status, json, bytes, headers: res.headers };
}

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

const expectStatus = (res, status, label) =>
  assert.equal(res.status, status, `${label} → ${res.status} ${res.bytes.toString("utf8").slice(0, 200)}`);

/** The path of a photo URL the server minted, relative to the API base. */
const imageRoute = (photoUrl) => `/images/${new URL(photoUrl).pathname.split("/").pop()}`;

/** A 1200 x 600 JPEG that says where it was taken. */
async function photoWithGps() {
  const jpeg = await require("sharp")({ create: { width: 1200, height: 600, channels: 3, background: "#c81e5a" } })
    .withExif({ IFD3: { GPSLatitudeRef: "N", GPSLatitude: "51/1 30/1 0/1" } })
    .jpeg()
    .toBuffer();
  assert.ok((await require("sharp")(jpeg).metadata()).exif, "the test photo carries EXIF");
  return { image: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
}

test("mani log and private photos, end to end (#990, #326)", async (t) => {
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
  const shades = [];
  const createUser = async (label) => {
    const externalId = `e2e-manis-${RUN_ID}-${label}`;
    const { rows } = await db.query(
      `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`,
      [externalId]
    );
    await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [rows[0].id, externalId]);
    users.push(rows[0].id);
    return rows[0].id;
  };
  const createShade = async (label) => {
    const id = await createTestShade(db, { brand: TEST_BRAND, name: `Mani ${label} ${RUN_ID}` });
    shades.push(id);
    return id;
  };
  const hold = async (user, shadeId, status = "owned") => {
    const { rows } = await db.query(
      `INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, $3)
       RETURNING inventory_item_id::text AS id`,
      [user, shadeId, status]
    );
    return rows[0].id;
  };
  const wears = async (user, shadeId) => {
    const { rows } = await db.query(
      `SELECT wear_count::int AS count, to_char(last_worn_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS last
       FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`,
      [user, shadeId]
    );
    return rows[0];
  };
  const maniCount = async (user) =>
    (await db.query(`SELECT count(*)::int AS n FROM manicure WHERE user_id = $1`, [user])).rows[0].n;

  try {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const shade = {
      red: await createShade("red"),
      blue: await createShade("blue"),
      wished: await createShade("wished"),
      otherOwn: await createShade("other-own"),
      unheld: await createShade("unheld"),
    };
    const redItem = await hold(owner, shade.red);
    await hold(owner, shade.blue);
    await hold(owner, shade.wished, "wishlist");
    await hold(other, shade.otherOwn);

    await t.test("one request sent twice, or five times at once, logs one mani and one wear", async () => {
      const body = { wornOn: "2026-11-02", clientRequestId: crypto.randomUUID(), polishes: [{ shadeId: shade.red }] };
      const first = await api("/manicures", { method: "POST", user: owner, body });
      expectStatus(first, 201, "first");
      const again = await api("/manicures", { method: "POST", user: owner, body });
      expectStatus(again, 200, "again");
      assert.equal(again.json.id, first.json.id);
      assert.equal(again.json.alreadyLogged, true);
      assert.equal(again.json.wearStats[0].wearCount, 1);

      const burst = { ...body, wornOn: "2026-11-03", clientRequestId: crypto.randomUUID() };
      const results = await Promise.all(
        Array.from({ length: 5 }, () => api("/manicures", { method: "POST", user: owner, body: burst }))
      );
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 200, 200, 201]);
      assert.equal(new Set(results.map((r) => r.json.id)).size, 1);
      assert.equal(await maniCount(owner), 2);
      assert.deepEqual(await wears(owner, shade.red), { count: 2, last: "2026-11-03" });

      // The id belongs to the user who sent it.
      const theirs = await api("/manicures", { method: "POST", user: other, body: { ...body, polishes: [{ shadeId: shade.otherOwn }] } });
      expectStatus(theirs, 201, "another user's mani with the same id");
      for (const id of [first.json.id, results[0].json.id]) {
        expectStatus(await api(`/manicures/${id}`, { method: "DELETE", user: owner }), 200, "cleanup");
      }
      assert.deepEqual(await wears(owner, shade.red), { count: 0, last: null });
    });

    await t.test("only the caller's owned polishes can be logged, and never a future date", async () => {
      const log = (polish, wornOn = "2026-11-02") =>
        api("/manicures", { method: "POST", user: owner, body: { wornOn, polishes: [{ shadeId: polish }] } });
      const wishlisted = await log(shade.wished);
      expectStatus(wishlisted, 400, "wishlist polish");
      assert.equal(wishlisted.json.error, "Only polishes you own can be logged as worn.");
      expectStatus(await log(shade.otherOwn), 404, "another user's polish");
      expectStatus(await log(shade.unheld), 404, "a catalog polish nobody holds");
      const inTwoDays = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
      expectStatus(await log(shade.red, inTwoDays), 400, "a future date");
      assert.equal(await maniCount(owner), 0);
    });

    await t.test("a mani keeps the look it was logged from, and the saved look says when it was worn (#1015)", async () => {
      const key = `french-modern:${shade.red},${shade.blue},-`;
      const look = { key, name: "Date night" };
      const wear = (user, wornOn, shadeId, worn = look) =>
        api("/manicures", { method: "POST", user, body: { wornOn, polishes: [{ shadeId }], look: worn } });
      const steps = [
        { role: "base", label: "Base", hex: "#C81E5A", source: "owned", shadeId: String(shade.red), brand: "B", name: "Red" },
        { role: "accent", label: "Tip", hex: "#1E3A78", source: "owned", shadeId: String(shade.blue), brand: "B", name: "Blue" },
        { role: "accent", label: "Accent nail", hex: "#D98A9E", source: "template" },
      ];
      const vibe = { occasion: "date", mood: "bold", finish: null, ownedOnly: false };
      const saved = await api("/looks", { method: "POST", user: owner, body: { id: key, templateId: "french-modern", name: "French Modern", vibe, steps } });
      expectStatus(saved, 201, "save the look");
      assert.equal(saved.json.worn, null);

      const manis = [await wear(owner, "2026-11-02", shade.red), await wear(owner, "2026-11-20", shade.red)];
      for (const mani of manis) expectStatus(mani, 201, "wear");
      assert.deepEqual(manis[0].json.look, look);
      // Logged with none of the look's polishes, a mani is not that look.
      const theirs = await wear(other, "2026-11-25", shade.otherOwn);
      expectStatus(theirs, 201, "their mani");
      assert.equal(theirs.json.look, null);
      // Somebody else's mani with the same key is not counted here.
      await db.query(`UPDATE manicure SET look_key = $2, look_name = $3 WHERE manicure_id = $1`, [theirs.json.id, look.key, look.name]);
      const worn = async (user) => (await api("/looks", { user })).json.looks.map((l) => l.worn);
      assert.deepEqual(await worn(owner), [{ count: 2, lastOn: "2026-11-20" }]);
      assert.deepEqual(await worn(other), []);
      const listed = (await api("/manicures", { user: owner })).json.manicures;
      assert.deepEqual(listed.map((m) => m.look), [look, look]);

      // With one of its polishes it is still that look; with none it is not.
      const edit = (body) => api(`/manicures/${manis[1].json.id}`, { method: "PATCH", user: owner, body });
      assert.deepEqual((await edit({ polishes: [{ shadeId: shade.blue }] })).json.look, look);
      const id = await createShade("not-in-the-look");
      await hold(owner, id);
      assert.equal((await edit({ polishes: [{ shadeId: id }] })).json.look, null);
      assert.deepEqual(await worn(owner), [{ count: 1, lastOn: "2026-11-02" }]);
      expectStatus(await wear(owner, "2026-11-02", shade.red, { key: "'; --", name: "x" }), 400, "a key that is none");

      for (const mani of manis) expectStatus(await api(`/manicures/${mani.json.id}`, { method: "DELETE", user: owner }), 200, "cleanup");
      expectStatus(await api(`/manicures/${theirs.json.id}`, { method: "DELETE", user: other }), 200, "cleanup");
      assert.deepEqual(await worn(owner), [null]);
      expectStatus(await api(`/looks?key=${encodeURIComponent(key)}`, { method: "DELETE", user: owner }), 204, "cleanup");
    });

    let maniId;
    await t.test("create, edit and delete keep the wear counts right in Postgres", async () => {
      const post = (wornOn, shadeId) =>
        api("/manicures", { method: "POST", user: owner, body: { wornOn, polishes: [{ shadeId }] } });
      const older = await post("2026-11-02", shade.red);
      const newer = await post("2026-11-09", shade.red);
      assert.deepEqual(await wears(owner, shade.red), { count: 2, last: "2026-11-09" });

      const edited = await api(`/manicures/${newer.json.id}`, {
        method: "PATCH",
        user: owner,
        body: { polishes: [{ shadeId: shade.blue }], notes: "swapped" },
      });
      expectStatus(edited, 200, "edit");
      assert.deepEqual(await wears(owner, shade.red), { count: 1, last: "2026-11-02" });
      assert.deepEqual(await wears(owner, shade.blue), { count: 1, last: "2026-11-09" });

      expectStatus(await api(`/manicures/${older.json.id}`, { method: "DELETE", user: owner }), 200, "delete");
      assert.deepEqual(await wears(owner, shade.red), { count: 0, last: null });
      maniId = newer.json.id;
    });

    await t.test("another user cannot see, change or delete the owner's mani", async () => {
      const before = await api(`/manicures/${maniId}`, { user: owner });
      expectStatus(before, 200, "owner read");
      const body = { notes: "taken over" };
      for (const [method, reqBody] of [["GET"], ["PATCH", body], ["PUT", body], ["DELETE"]]) {
        expectStatus(await api(`/manicures/${maniId}`, { method, user: other, body: reqBody }), 404, `other ${method}`);
        expectStatus(await api(`/manicures/${maniId}`, { method, body: reqBody }), 401, `anonymous ${method}`);
      }
      const listed = await api(`/manicures?shadeId=${shade.blue}`, { user: other });
      assert.deepEqual([listed.status, listed.json.total], [200, 0], "the filter finds nothing of the owner's");
      const theirs = await api("/manicures", { user: other });
      assert.ok(!theirs.json.manicures.some((m) => m.id === maniId));
      expectStatus(await api("/manicures"), 401, "anonymous list");
      assert.deepEqual((await api(`/manicures/${maniId}`, { user: owner })).json, before.json, "unchanged");
    });

    const photo = await photoWithGps();
    const mediaRows = async () =>
      (await db.query(`SELECT count(*)::int AS n FROM image_asset WHERE owner_type = 'user' AND owner_id = $1`, [owner])).rows[0].n;

    /** The same promises for both photo routes: `read` answers the photo's URL as `user` sees it, or null. */
    async function checkPhotoRoute(st, route, readUrl) {
      for (const [method, body] of [["PUT", photo], ["DELETE"]]) {
        expectStatus(await api(route, { method, user: other, body }), 404, `other ${method} before`);
        expectStatus(await api(route, { method, body }), 401, `anonymous ${method}`);
      }
      const upload = await api(route, { method: "PUT", user: owner, body: photo });
      if (upload.status === 503) return skipOrFail(st, "the host has no blob storage (AZURE_STORAGE_CONNECTION)");
      expectStatus(upload, 201, "upload");
      assert.ok(!/blob\.core|devstoreaccount1/.test(upload.bytes.toString("utf8")), "no raw blob URL in the answer");

      const url = await readUrl(owner);
      assert.match(url, /\/api\/images\/v3\./, "an owner-scoped URL");
      const image = imageRoute(url);
      const seen = await api(image, { user: owner });
      expectStatus(seen, 200, "owner reads the photo");
      const sharp = require("sharp");
      const stored = await sharp(seen.bytes).metadata();
      assert.equal(stored.exif, undefined, "no EXIF, so no location");
      assert.equal(stored.width, 1200);
      const tile = await api(`${image}?w=240&h=240&fit=cover&fm=webp`, { user: owner });
      const small = await sharp(tile.bytes).metadata();
      assert.deepEqual([tile.status, small.format, small.width, small.height], [200, "webp", 240, 240], "a small copy for tiles");
      expectStatus(await api(image, { user: other }), 403, "other reads the photo");
      expectStatus(await api(image), 401, "anonymous reads the photo");

      // Another user can neither replace nor delete it.
      expectStatus(await api(route, { method: "PUT", user: other, body: photo }), 404, "other replaces");
      expectStatus(await api(route, { method: "DELETE", user: other }), 404, "other deletes");
      expectStatus(await api(image, { user: owner }), 200, "still there");

      // Replacing removes the old file. Its URL is still validly signed, so 404 means the blob is gone.
      expectStatus(await api(route, { method: "PUT", user: owner, body: photo }), 200, "replace");
      expectStatus(await api(image, { user: owner }), 404, "the replaced file");
      const replacement = imageRoute(await readUrl(owner));
      expectStatus(await api(replacement, { user: owner }), 200, "the new file");
      assert.equal(await mediaRows(), 1);

      expectStatus(await api(route, { method: "DELETE", user: owner }), 204, "delete");
      expectStatus(await api(replacement, { user: owner }), 404, "the deleted file");
      assert.equal(await readUrl(owner), null);
      assert.equal(await mediaRows(), 0);
      expectStatus(await api(route, { method: "DELETE", user: owner }), 204, "delete again");
    }

    await t.test("mani photo: upload, owner-only view, replace, delete", async (st) => {
      const readUrl = async (user) => (await api(`/manicures/${maniId}`, { user })).json.photoUrl;
      await checkPhotoRoute(st, `/manicures/${maniId}/photo`, readUrl);
    });

    await t.test("nail photo: upload, owner-only view, replace, delete (#326)", async (st) => {
      const route = `/inventory/${redItem}/nail-photo`;
      expectStatus(await api(route, { user: other }), 404, "other GET");
      const readUrl = async (user) => (await api(route, { user })).json.photo?.imageUrl ?? null;
      await checkPhotoRoute(st, route, readUrl);
    });

    await t.test("a mani takes its photo with it, and nobody can attach another user's photo", async (st) => {
      const upload = await api(`/manicures/${maniId}/photo`, { method: "PUT", user: owner, body: photo });
      if (upload.status === 503) return skipOrFail(st, "the host has no blob storage (AZURE_STORAGE_CONNECTION)");
      const steal = await api("/manicures", {
        method: "POST",
        user: other,
        body: { wornOn: "2026-11-02", photoImageId: upload.json.photoImageId, polishes: [{ shadeId: shade.otherOwn }] },
      });
      expectStatus(steal, 404, "attach the owner's photo");
      expectStatus(await api(`/manicures/${maniId}`, { method: "DELETE", user: owner }), 200, "delete the mani");
      expectStatus(await api(imageRoute(upload.json.photoUrl), { user: owner }), 404, "its photo's file");
      assert.equal(await mediaRows(), 0);
    });
  } finally {
    // Blobs were removed through the API above; a failed run leaves its rows to the orphan sweep.
    await db.query(`DELETE FROM manicure WHERE user_id = ANY($1::bigint[])`, [users]).catch(() => {});
    await deleteTestShades(db, shades).catch(() => {});
    await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [users]).catch(() => {});
    await db.end();
  }
});
