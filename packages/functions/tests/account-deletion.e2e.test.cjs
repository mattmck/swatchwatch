/**
 * End-to-end test for self-serve account deletion (#539): `DELETE /api/account`.
 *
 * Two brand-new users (so the seeded users 1 and 2 that the other suites share are never
 * deleted) each get data in every user-owned table; one deletes their account. The test then
 * proves, by reading Postgres directly, that every row of the deleted user is gone, that every row
 * of the other user is byte-for-byte unchanged, and that the shared catalog is untouched (a
 * fingerprint of every catalog shade, brand and source image, not one sample row).
 *
 * It also covers, against the real SQL: a private shade of the deleted user that the other user
 * holds (it stays, with no creator); photos left by an account an admin merged into each user (the
 * deleted user's goes, the other user's stays); a mani photo; and the refusals through the real
 * route (403 for an admin, 409 for the owner of a bottle-eval sample and for the owner of a frame
 * in someone else's sample).
 *
 * The last case is the admin route, `DELETE /api/users-admin/{id}` (#1214), against the real SQL:
 * the refusals, the way through for a suspended account whose stored role is still `admin`, the
 * audit row, and that nobody else's rows change.
 *
 * Runs against a live local Functions host started with AUTH_DEV_BYPASS=true (default
 * http://localhost:7071/api) and needs the host's Postgres (named in PGDATABASE or
 * DATABASE_URL) to create the users and to check the rows. The users are
 * inserted directly, which is what a first sign-in does; their tokens are `dev:<user_id>`.
 *
 * Blobs: when the host has blob storage (AZURE_STORAGE_CONNECTION: Azurite locally and in CI's
 * "API E2E" job) both users upload a real nail photo through the API, and after the deletion the
 * other user's photo is still served. On a host without it the photos are `image_asset` rows only: the deleted user's blob deletes fail, which must leave those rows in
 * place for the orphan-media sweep (`mediaPending`), and the other user's rows stay as they were.
 *
 * Every case skips (not fails) when the host or database is missing, unless
 * E2E_REQUIRE_HOST=true (CI's "API E2E" job), where a missing requirement fails instead.
 *
 * Run: node --test tests/account-deletion.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { pgConfig } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
// Distinct from the other suites' test brands so cleanups never collide.
const TEST_BRAND = "__TEST__ACCT__";
const EXTERNAL_ID_PREFIX = `e2e-account-deletion-${RUN_ID}`;
// Seed catalog shade (migration 003) both users add: shared catalog data that must survive.
const SEED_BRAND = "Butter London";
const SEED_SHADE = "Teddy Girl";
// Same account/container shape the host writes; only used for the row-only (no storage) case.
const FAKE_MEDIA_BASE = "http://127.0.0.1:10000/devstoreaccount1/nail-photos";

/** Tables with a `user_id` column that belong to one user. */
const USER_TABLES = [
  "user_inventory_item",
  "inventory_event",
  "manicure",
  "user_look",
  "look_share",
  "wishlist_share",
  "capture_session",
  "capture_answer",
  "capture_frame_attempt",
  "user_shade_barcode",
  "polish_import_session",
  "user_submission",
  "user_external_identities",
  "click_event",
  "user_email_preference",
  "email_message",
];

async function api(route, { method = "GET", headers = {}, body, timeoutMs = 60000 } = {}) {
  const res = await fetch(`${BASE}${route}`, {
    method,
    headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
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
  return { status: res.status, json, text };
}

function skipOrFail(t, reason) {
  if (REQUIRE_HOST) assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
  t.skip(reason);
}

const sha256Hex = (value) => crypto.createHash("sha256").update(value).digest("hex");

async function createUser(db, label, role = "user") {
  const externalId = `${EXTERNAL_ID_PREFIX}-${label}`;
  const created = await db.query(
    `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, $2) RETURNING user_id::text AS id`,
    [externalId, role]
  );
  const id = Number(created.rows[0].id);
  await db.query(`INSERT INTO user_external_identities (user_id, external_id) VALUES ($1, $2)`, [id, externalId]);
  return { id, externalId, label, headers: { Authorization: `Bearer dev:${id}` } };
}

/** Give `user` at least one row in every user-owned table. Returns ids the checks need. */
async function seedUserData(db, user, seedShadeId, st) {
  // Through the API (the real write paths): a private polish, a catalog polish, a mani, a capture session.
  const privateName = `Account Deletion ${user.label} ${RUN_ID}`;
  const created = await api("/polishes", {
    method: "POST",
    headers: user.headers,
    body: { brand: TEST_BRAND, name: privateName, finish: "creme", quantity: 1, notes: `notes-${user.label}-${RUN_ID}` },
  });
  assert.equal(created.status, 201, `${user.label} create private polish → ${created.status} ${created.text}`);
  const privateShadeId = Number(created.json.id);
  const inventoryItemId = Number(created.json.inventoryItemId);
  assert.ok(privateShadeId > 0 && inventoryItemId > 0, `unexpected create response: ${created.text}`);

  const adopted = await api("/polishes", {
    method: "POST",
    headers: user.headers,
    body: { shadeId: String(seedShadeId), quantity: 1 }, // adopting needs a string id
  });
  assert.equal(adopted.status, 201, `${user.label} add catalog polish → ${adopted.status} ${adopted.text}`);
  const adoptedItemId = Number(adopted.json.inventoryItemId);
  assert.ok(adoptedItemId > 0, `unexpected adopt response: ${adopted.text}`);

  const mani = await api("/manicures", {
    method: "POST",
    headers: user.headers,
    body: { wornOn: "2026-12-01", notes: `mani-${user.label}`, polishes: [{ shadeId: privateShadeId }, { shadeId: seedShadeId, role: "topper" }] },
  });
  assert.equal(mani.status, 201, `${user.label} log mani → ${mani.status} ${mani.text}`);
  const manicureId = Number(mani.json.id);
  assert.ok(manicureId > 0, `unexpected mani response: ${mani.text}`);

  const capture = await api("/capture/start", {
    method: "POST",
    headers: user.headers,
    body: { metadata: { source: `account-deletion-e2e-${RUN_ID}` } },
  });
  assert.equal(capture.status, 201, `${user.label} capture start → ${capture.status} ${capture.text}`);
  const session = await db.query(
    `SELECT capture_session_id::text AS id FROM capture_session WHERE capture_uuid = $1 AND user_id = $2`,
    [capture.json.captureId, user.id]
  );
  const captureSessionId = Number(session.rows[0].id);

  // A real nail photo when the host has blob storage; otherwise an image_asset row only.
  const sharp = require("sharp");
  const jpeg = await sharp({ create: { width: 16, height: 8, channels: 3, background: "#c81e5a" } }).jpeg().toBuffer();
  const upload = await api(`/inventory/${inventoryItemId}/nail-photo`, {
    method: "PUT",
    headers: user.headers,
    body: { image: `data:image/jpeg;base64,${jpeg.toString("base64")}` },
  });
  let photoUrl = null;
  // Where this host keeps private media: the real container when it has storage, a made-up one otherwise.
  let mediaBase = FAKE_MEDIA_BASE;
  const insertMediaRow = async (ownerId, blobName) =>
    (
      await db.query(
        `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256, copyright_status, captured_at)
         VALUES ('user', $1, $2, $3, 'user_uploaded', now())
         RETURNING image_id`,
        [ownerId, `${mediaBase}/${blobName}`, sha256Hex(blobName)]
      )
    ).rows[0].image_id;
  if (upload.status === 503) {
    st.diagnostic(`Blob storage is not configured on the host; ${user.label}'s photos are rows without a blob.`);
    const imageId = await insertMediaRow(user.id, `${user.id}/nail/${RUN_ID}.jpg`);
    await db.query(
      `INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`,
      [inventoryItemId, imageId]
    );
    const maniImageId = await insertMediaRow(user.id, `${user.id}/manicures/${manicureId}/${RUN_ID}.jpg`);
    await db.query(`UPDATE manicure SET photo_image_id = $1 WHERE manicure_id = $2 AND user_id = $3`, [maniImageId, manicureId, user.id]);
  } else {
    assert.ok([200, 201].includes(upload.status), `${user.label} nail photo upload → ${upload.status} ${upload.text}`);
    photoUrl = upload.json.photo.imageUrl;
    const maniPhoto = await api(`/manicures/${manicureId}/photo`, {
      method: "PUT",
      headers: user.headers,
      body: { image: `data:image/jpeg;base64,${jpeg.toString("base64")}` },
    });
    assert.ok([200, 201].includes(maniPhoto.status), `${user.label} mani photo upload → ${maniPhoto.status} ${maniPhoto.text}`);
    const stored = await db.query(
      `SELECT ia.storage_url AS url FROM inventory_nail_photo np JOIN image_asset ia ON ia.image_id = np.image_id
       WHERE np.inventory_item_id = $1`,
      [inventoryItemId]
    );
    const marker = `/${user.id}/`;
    mediaBase = stored.rows[0].url.slice(0, stored.rows[0].url.indexOf(marker));
  }
  const maniPhotoRows = await db.query(`SELECT photo_image_id FROM manicure WHERE manicure_id = $1`, [manicureId]);
  assert.ok(maniPhotoRows.rows[0].photo_image_id, `${user.label}'s mani has a photo`);

  // What an admin merge leaves behind: an account that no longer exists, whose photo row still
  // carries its id and folder, pointed at by a nail photo row that now belongs to this user.
  const mergedAccount = await db.query(
    `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`,
    [`${EXTERNAL_ID_PREFIX}-merged-into-${user.label}`]
  );
  const mergedOwnerId = Number(mergedAccount.rows[0].id);
  await db.query(`DELETE FROM app_user WHERE user_id = $1`, [mergedOwnerId]);
  const mergedImageId = await insertMediaRow(mergedOwnerId, `${mergedOwnerId}/nail/${RUN_ID}.jpg`);
  await db.query(
    `INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`,
    [adoptedItemId, mergedImageId]
  );

  // Straight into the tables that have no simple API path (flags off, multi-step flows).
  const frameImage = await db.query(
    `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256, captured_at)
     VALUES ('user', $1, $2, $3, now())
     RETURNING image_id`,
    [user.id, `inline://capture/${capture.json.captureId}/${sha256Hex(`frame-${user.id}`)}.jpg`, sha256Hex(`frame-${user.id}`)]
  );
  await db.query(`INSERT INTO capture_frame (capture_session_id, image_id, frame_type) VALUES ($1, $2, 'label')`, [
    captureSessionId,
    frameImage.rows[0].image_id,
  ]);
  const question = await db.query(
    `INSERT INTO capture_question (capture_session_id, question_key, prompt, question_type)
     VALUES ($1, 'finish', 'Which finish?', 'single_select')
     RETURNING capture_question_id`,
    [captureSessionId]
  );
  await db.query(`INSERT INTO capture_answer (capture_question_id, user_id, answer_json) VALUES ($1, $2, '{"value":"creme"}')`, [
    question.rows[0].capture_question_id,
    user.id,
  ]);
  await db.query(
    `INSERT INTO user_shade_barcode (user_id, gtin, shade_id, capture_session_id) VALUES ($1, $2, $3, $4)`,
    [user.id, `20000009${String(user.id).padStart(5, "0")}`.slice(0, 13), privateShadeId, captureSessionId]
  );
  const look = await db.query(
    `INSERT INTO user_look (user_id, look_key, template_id, name, vibe, steps)
     VALUES ($1, $2, 'e2e-template', 'E2E look', '{}'::jsonb, $3::jsonb)
     RETURNING user_look_id`,
    [user.id, `e2e-template:${privateShadeId}`, JSON.stringify([{ role: "color", hex: "#C81E5A", shadeId: String(privateShadeId) }])]
  );
  await db.query(`INSERT INTO look_share (user_look_id, user_id, token_hash, token_salt) VALUES ($1, $2, $3, $4)`, [
    look.rows[0].user_look_id,
    user.id,
    sha256Hex(`look-${user.id}-${RUN_ID}`),
    crypto.randomBytes(16).toString("hex"),
  ]);
  await db.query(`INSERT INTO wishlist_share (user_id, token_hash, token_salt) VALUES ($1, $2, $3)`, [
    user.id,
    sha256Hex(`wishlist-${user.id}-${RUN_ID}`),
    crypto.randomBytes(16).toString("hex"),
  ]);
  await db.query(
    `INSERT INTO polish_import_session (import_session_id, user_id, file_name, payload) VALUES ($1, $2, 'e2e.csv', '{"rows":[]}'::jsonb)`,
    [crypto.randomUUID(), user.id]
  );
  await db.query(`INSERT INTO user_submission (user_id, submission_type) VALUES ($1, 'add_polish')`, [user.id]);
  // The frame cap's ledger (#568): one row per frame a user sent. Sending a real frame would need
  // the vision flag, so write the row the way the route does.
  await db.query(`INSERT INTO capture_frame_attempt (user_id) VALUES ($1)`, [user.id]);
  // Optional email (#1081): a yes and a welcome that went out.
  await db.query(
    `INSERT INTO user_email_preference (user_id, welcome_opt_in, newsletter_opt_in, source)
     VALUES ($1, true, true, 'account_page')`,
    [user.id]
  );
  await db.query(`INSERT INTO email_message (user_id, kind, status) VALUES ($1, 'welcome', 'sent')`, [user.id]);
  // click_event needs a retailer offer; the dev seed may not have one, so it is optional.
  await db.query(
    `INSERT INTO click_event (offer_id, user_id, platform)
     SELECT offer_id, $1, 'web' FROM retailer_offer ORDER BY offer_id LIMIT 1`,
    [user.id]
  );

  return {
    privateShadeId,
    inventoryItemId,
    photoUrl,
    mediaBase,
    mergedOwnerId,
    mergedImageId: Number(mergedImageId),
    lookTokenHash: sha256Hex(`look-${user.id}-${RUN_ID}`),
    wishlistTokenHash: sha256Hex(`wishlist-${user.id}-${RUN_ID}`),
  };
}

/** Everything the database holds for one user, as stable text, to compare before and after. */
async function userSnapshot(db, userId) {
  const snapshot = {};
  for (const table of USER_TABLES) {
    const rows = await db.query(`SELECT to_jsonb(t.*)::text AS data FROM ${table} t WHERE t.user_id = $1 ORDER BY 1`, [userId]);
    snapshot[table] = rows.rows.map((r) => r.data);
  }
  const more = {
    app_user: `SELECT to_jsonb(t.*)::text AS data FROM app_user t WHERE t.user_id = $1`,
    image_asset: `SELECT to_jsonb(t.*)::text AS data FROM image_asset t WHERE t.owner_type = 'user' AND t.owner_id = $1 ORDER BY 1`,
    inventory_nail_photo: `SELECT to_jsonb(t.*)::text AS data FROM inventory_nail_photo t
                           JOIN user_inventory_item ui ON ui.inventory_item_id = t.inventory_item_id WHERE ui.user_id = $1 ORDER BY 1`,
    manicure_polish: `SELECT to_jsonb(t.*)::text AS data FROM manicure_polish t
                      JOIN manicure m ON m.manicure_id = t.manicure_id WHERE m.user_id = $1 ORDER BY 1`,
    capture_frame: `SELECT to_jsonb(t.*)::text AS data FROM capture_frame t
                    JOIN capture_session cs ON cs.capture_session_id = t.capture_session_id WHERE cs.user_id = $1 ORDER BY 1`,
    capture_question: `SELECT to_jsonb(t.*)::text AS data FROM capture_question t
                       JOIN capture_session cs ON cs.capture_session_id = t.capture_session_id WHERE cs.user_id = $1 ORDER BY 1`,
    private_shades: `SELECT to_jsonb(t.*)::text AS data FROM shade t WHERE t.created_by_user_id = $1 ORDER BY 1`,
    // Photos of any owner that this user's nail photo rows or manis point at (a merged account's included).
    photos_pointed_at: `SELECT to_jsonb(ia.*)::text AS data FROM image_asset ia
                        WHERE ia.image_id IN (
                          SELECT np.image_id FROM inventory_nail_photo np
                          JOIN user_inventory_item ui ON ui.inventory_item_id = np.inventory_item_id WHERE ui.user_id = $1
                          UNION SELECT m.photo_image_id FROM manicure m WHERE m.user_id = $1
                        ) ORDER BY 1`,
  };
  for (const [name, sql] of Object.entries(more)) {
    snapshot[name] = (await db.query(sql, [userId])).rows.map((r) => r.data);
  }
  return snapshot;
}

const counts = (snapshot) => Object.fromEntries(Object.entries(snapshot).map(([table, rows]) => [table, rows.length]));

test("account deletion e2e: one user's delete removes their data and nobody else's", async (t) => {
  // ── Requirements ─────────────────────────────────────────────────────────
  try {
    const probe = await api("/reference/finishes", { timeoutMs: 3000 });
    if (probe.status !== 200) {
      skipOrFail(t, `host at ${BASE} is not healthy (GET /reference/finishes → ${probe.status})`);
      return;
    }
  } catch (error) {
    skipOrFail(t, `Functions host not reachable at ${BASE} (${error.cause?.code || error.name})`);
    return;
  }
  let Client;
  try {
    ({ Client } = require("pg"));
  } catch (error) {
    skipOrFail(t, `the pg module is not available (${error.message})`);
    return;
  }
  const db = new Client(pgConfig());
  try {
    await db.connect();
  } catch (error) {
    skipOrFail(t, `cannot reach the host's Postgres (${error.message}); set PG* or DATABASE_URL`);
    return;
  }

  const createdUserIds = [];
  // Ids of accounts that no longer exist but still own image_asset rows of this run.
  const mediaOwnerIds = [];
  t.after(async () => {
    // Whatever is left of this run: the surviving users (cascade), their media rows and private shades.
    try {
      if (createdUserIds.length > 0) {
        await db.query(`DELETE FROM user_inventory_item WHERE user_id = ANY($1::bigint[])`, [createdUserIds]);
        await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [createdUserIds]);
        await db.query(`DELETE FROM image_asset WHERE owner_type = 'user' AND owner_id = ANY($1::bigint[])`, [
          [...createdUserIds, ...mediaOwnerIds],
        ]);
      }
      await db.query(
        `DELETE FROM shade s USING brand b
         WHERE b.brand_id = s.brand_id AND b.name_canonical = $1 AND s.status = 'user_submitted'
           AND s.shade_name_canonical LIKE $2
           AND NOT EXISTS (SELECT 1 FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id)`,
        [TEST_BRAND, `%${RUN_ID}`]
      );
    } catch (error) {
      t.diagnostic(`cleanup failed: ${error.message}`);
    } finally {
      await db.end().catch(() => {});
    }
  });

  const leaver = await createUser(db, "leaver");
  const stayer = await createUser(db, "stayer");
  createdUserIds.push(leaver.id, stayer.id);

  const devProbe = await api("/polishes?pageSize=1", { headers: leaver.headers });
  if (devProbe.status !== 200) {
    skipOrFail(t, `host rejected a dev token (GET /polishes → ${devProbe.status}); start it with AUTH_DEV_BYPASS=true on the same database`);
    return;
  }

  const search = await api(`/catalog/search?q=${encodeURIComponent(SEED_SHADE)}`, { headers: leaver.headers });
  assert.equal(search.status, 200, search.text);
  const seed = search.json.results.find((r) => r.brand === SEED_BRAND && r.name === SEED_SHADE);
  assert.ok(seed, `dev seed shade ${SEED_BRAND} — ${SEED_SHADE} (migration 003) not found`);
  const seedShadeId = Number(seed.shadeId);

  let leaverData;
  let stayerData;
  let stayerBefore;
  let catalogBefore;
  let fingerprintBefore;
  let sharedShadeId;

  // The whole shared catalog: every shade that is not a user's private one, every brand and every
  // source image, as a count and a hash of the columns a deletion could damage. The `__TEST__…`
  // brands, and the images of `__TEST__…` sources, are left out: the other e2e suites create and remove their own at the same time.
  const catalogFingerprint = async () =>
    (
      await db.query(
        `SELECT
           (SELECT jsonb_build_object('count', count(*), 'hash', md5(COALESCE(string_agg(
                     concat_ws('|', s.shade_id, s.brand_id, s.shade_name_canonical, s.status, s.finishes::text,
                               s.vendor_hex, s.created_by_user_id, s.merged_into_shade_id), ',' ORDER BY s.shade_id), '')))::text
            FROM shade s JOIN brand b ON b.brand_id = s.brand_id
            WHERE s.status <> 'user_submitted' AND upper(left(b.name_canonical, 8)) <> '__TEST__') AS shades,
           (SELECT jsonb_build_object('count', count(*), 'hash', md5(COALESCE(string_agg(
                     concat_ws('|', b.brand_id, b.name_canonical), ',' ORDER BY b.brand_id), '')))::text
            FROM brand b WHERE upper(left(b.name_canonical, 8)) <> '__TEST__') AS brands,
           (SELECT jsonb_build_object('count', count(*), 'hash', md5(COALESCE(string_agg(
                     concat_ws('|', ia.image_id, ia.owner_id, ia.storage_url), ',' ORDER BY ia.image_id), '')))::text
            FROM image_asset ia WHERE ia.owner_type = 'source' AND NOT EXISTS (
              SELECT 1 FROM data_source d WHERE d.data_source_id = ia.owner_id AND upper(left(d.name, 8)) = '__TEST__')) AS source_images`
      )
    ).rows[0];

  const catalogSnapshot = async () =>
    (
      await db.query(
        // Identity columns only: other suites run at the same time and may touch timestamps.
        `SELECT (SELECT jsonb_build_object('id', s.shade_id, 'brand', s.brand_id, 'name', s.shade_name_canonical,
                                           'status', s.status, 'finishes', s.finishes, 'vendorHex', s.vendor_hex,
                                           'createdBy', s.created_by_user_id)::text
                 FROM shade s WHERE s.shade_id = $1) AS shade,
                (SELECT to_jsonb(b.*)::text FROM brand b WHERE b.name_canonical = $2) AS test_brand`,
        [seedShadeId, TEST_BRAND]
      )
    ).rows[0];

  await t.test("setup: both users have data in every user-owned table", async (st) => {
    leaverData = await seedUserData(db, leaver, seedShadeId, st);
    stayerData = await seedUserData(db, stayer, seedShadeId, st);
    mediaOwnerIds.push(leaverData.mergedOwnerId, stayerData.mergedOwnerId);

    // A second private shade of the leaver that the stayer also holds: it must outlive the leaver.
    const shared = await api("/polishes", {
      method: "POST",
      headers: leaver.headers,
      body: { brand: TEST_BRAND, name: `Account Deletion shared ${RUN_ID}`, finish: "creme", quantity: 1 },
    });
    assert.equal(shared.status, 201, `leaver create shared private polish → ${shared.status} ${shared.text}`);
    sharedShadeId = Number(shared.json.id);
    await db.query(`INSERT INTO user_inventory_item (user_id, shade_id, quantity, status) VALUES ($1, $2, 1, 'owned')`, [
      stayer.id,
      sharedShadeId,
    ]);

    for (const user of [leaver, stayer]) {
      const have = counts(await userSnapshot(db, user.id));
      for (const [table, count] of Object.entries(have)) {
        if (table === "click_event") continue; // optional: needs a seeded retailer offer
        assert.ok(count > 0, `${user.label} has no ${table} rows; the test would prove nothing for that table`);
      }
      assert.equal(have.private_shades, user === leaver ? 2 : 1);
      assert.equal(have.image_asset, 3, "a nail photo, a mani photo and a capture frame");
      assert.equal(have.photos_pointed_at, 3, "their nail photo, their mani photo and the merged account's photo");
    }
    stayerBefore = await userSnapshot(db, stayer.id);
    catalogBefore = await catalogSnapshot();
    fingerprintBefore = await catalogFingerprint();
    const sizes = Object.fromEntries(Object.entries(fingerprintBefore).map(([name, value]) => [name, JSON.parse(value).count]));
    st.diagnostic(`catalog fingerprint covers ${JSON.stringify(sizes)}`);
    assert.ok(sizes.shades > 0 && sizes.brands > 0, "the catalog fingerprint is empty; it would prove nothing");
  });

  await t.test("refuses an admin, a bottle-eval sample owner and a frame owner through the route", async () => {
    const admin = await createUser(db, "admin", "admin");
    const sampleOwner = await createUser(db, "sample-owner");
    const frameOwner = await createUser(db, "frame-owner");
    createdUserIds.push(admin.id, sampleOwner.id, frameOwner.id);

    const sample = await db.query(
      `INSERT INTO bottle_eval_sample (brand_text, shade_text, created_by_user_id) VALUES ($1, $2, $3) RETURNING sample_id`,
      [TEST_BRAND, `eval ${RUN_ID}`, sampleOwner.id]
    );
    const sampleId = sample.rows[0].sample_id;
    // A frame this user uploaded into the other user's sample: its image is stored under the uploader's id.
    const frameImage = await db.query(
      `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256, captured_at)
       VALUES ('user', $1, $2, $3, now())
       RETURNING image_id`,
      [frameOwner.id, `${leaverData.mediaBase}/${frameOwner.id}/bottle-eval/${sampleId}/${RUN_ID}.jpg`, sha256Hex(`eval-frame-${RUN_ID}`)]
    );
    await db.query(
      `INSERT INTO bottle_eval_frame (sample_id, image_id, surface, frame_type, position, content_type)
       VALUES ($1, $2, 'front', 'label', 1, 'image/jpeg')`,
      [sampleId, frameImage.rows[0].image_id]
    );

    const state = async () =>
      (
        await db.query(
          `SELECT (SELECT count(*) FROM app_user WHERE user_id = ANY($1::bigint[]))::int AS users,
                  (SELECT count(*) FROM bottle_eval_sample WHERE sample_id = $2)::int AS samples,
                  (SELECT count(*) FROM bottle_eval_frame WHERE sample_id = $2)::int AS frames,
                  (SELECT count(*) FROM image_asset WHERE image_id = $3)::int AS frame_images`,
          [[admin.id, sampleOwner.id, frameOwner.id], sampleId, frameImage.rows[0].image_id]
        )
      ).rows[0];
    const before = await state();
    assert.deepEqual(before, { users: 3, samples: 1, frames: 1, frame_images: 1 });

    for (const [user, status, code] of [
      [admin, 403, "admin_account"],
      [sampleOwner, 409, "owns_admin_data"],
      [frameOwner, 409, "owns_admin_data"],
    ]) {
      const res = await api("/account", { method: "DELETE", headers: user.headers, body: { confirm: "DELETE" } });
      assert.equal(res.status, status, `${user.label} → ${res.status} ${res.text}`);
      assert.equal(res.json.code, code, user.label);
      assert.ok(res.json.error, `${user.label} gets a message to show`);
    }
    assert.deepEqual(await state(), before, "a refused delete removed something");
  });

  await t.test("refuses without a token, and without the confirmation value", async () => {
    const anonymous = await api("/account", { method: "DELETE", body: { confirm: "DELETE" } });
    assert.equal(anonymous.status, 401);

    const before = await userSnapshot(db, leaver.id);
    for (const body of [undefined, {}, { confirm: "delete" }, { confirm: true }, { confirmation: "DELETE" }]) {
      const res = await api("/account", { method: "DELETE", headers: leaver.headers, body });
      assert.equal(res.status, 400, `${JSON.stringify(body)} → ${res.status} ${res.text}`);
      assert.equal(res.json.code, "confirmation_required");
    }
    assert.deepEqual(await userSnapshot(db, leaver.id), before, "a refused request deleted something");

    const preflight = await api("/account", { method: "OPTIONS" });
    assert.equal(preflight.status, 204, `OPTIONS /account → ${preflight.status}`);
  });

  let deleteResponse;
  await t.test("the leaver deletes their account; a spoofed user id in the request is ignored", async () => {
    // The id only ever comes from the token: naming the other user must not redirect the delete.
    deleteResponse = await api(`/account?userId=${stayer.id}&user_id=${stayer.id}`, {
      method: "DELETE",
      headers: leaver.headers,
      body: { confirm: "DELETE", userId: stayer.id, user_id: stayer.id },
    });
    assert.equal(deleteResponse.status, 200, `DELETE /account → ${deleteResponse.status} ${deleteResponse.text}`);
    assert.equal(deleteResponse.json.deleted, true);
    assert.match(deleteResponse.json.message, /sign-in/i, "the response says the sign-in identity is not deleted");
    assert.equal(typeof deleteResponse.json.mediaPending, "number");
  });

  await t.test("every row of the deleted user is gone", async () => {
    const after = counts(await userSnapshot(db, leaver.id));
    const imageRowsLeft = after.image_asset;
    delete after.image_asset;
    for (const [table, count] of Object.entries(after)) {
      assert.equal(count, 0, `${table} still has ${count} row(s) of the deleted user`);
    }
    const shade = await db.query(`SELECT 1 FROM shade WHERE shade_id = $1`, [leaverData.privateShadeId]);
    assert.equal(shade.rowCount, 0, "the deleted user's private shade is gone");

    // The private shade the other user also holds stays, with no creator.
    const sharedShade = await db.query(
      `SELECT status, created_by_user_id AS "createdBy",
              (SELECT count(*) FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id)::int AS holders
       FROM shade s WHERE s.shade_id = $1`,
      [sharedShadeId]
    );
    assert.deepEqual(sharedShade.rows[0], { status: "user_submitted", createdBy: null, holders: 1 });

    // Share links: the token hashes no longer resolve to anything.
    const shares = await db.query(
      `SELECT (SELECT count(*) FROM look_share WHERE token_hash = $1)::int AS looks,
              (SELECT count(*) FROM wishlist_share WHERE token_hash = $2)::int AS wishlists`,
      [leaverData.lookTokenHash, leaverData.wishlistTokenHash]
    );
    assert.deepEqual(shares.rows[0], { looks: 0, wishlists: 0 });

    // Media rows: gone once their blob is gone; a blob the host could not delete keeps its row for
    // the orphan-media sweep and is reported as pending. The photo of the account merged into the
    // leaver is the leaver's too. Never more rows than pending blobs.
    const mergedRowsLeft = (
      await db.query(`SELECT count(*)::int AS n FROM image_asset WHERE owner_type = 'user' AND owner_id = $1`, [leaverData.mergedOwnerId])
    ).rows[0].n;
    const rowsLeft = imageRowsLeft + mergedRowsLeft;
    assert.equal(
      rowsLeft,
      deleteResponse.json.mediaPending,
      `image_asset rows left (${rowsLeft}) must equal mediaPending (${deleteResponse.json.mediaPending})`
    );
    assert.ok(imageRowsLeft <= 2, "the blob-less capture frame row is always deleted");
    if (leaverData.photoUrl) {
      assert.equal(deleteResponse.json.mediaPending, 0, "with blob storage configured every photo blob is deleted");
      assert.equal(mergedRowsLeft, 0, "the merged account's photo row is gone with the leaver");
    } else {
      assert.equal(deleteResponse.json.mediaPending, 3, "without storage: the nail photo, the mani photo and the merged account's photo wait for the sweep");
    }
  });

  await t.test("the other user's rows and photos are untouched", async () => {
    assert.deepEqual(await userSnapshot(db, stayer.id), stayerBefore);
    // The photo of the account merged into the stayer is not the leaver's to delete.
    const mergedIntoStayer = await db.query(`SELECT owner_id::text AS "ownerId" FROM image_asset WHERE image_id = $1`, [
      stayerData.mergedImageId,
    ]);
    assert.deepEqual(mergedIntoStayer.rows, [{ ownerId: String(stayerData.mergedOwnerId) }]);

    const list = await api(`/polishes?scope=collection&search=${encodeURIComponent(TEST_BRAND)}`, { headers: stayer.headers });
    assert.equal(list.status, 200, list.text);
    assert.ok(
      list.json.polishes.some((p) => Number(p.id) === stayerData.privateShadeId),
      "the other user still sees their private polish"
    );
    assert.ok(
      list.json.polishes.some((p) => Number(p.id) === sharedShadeId),
      "the other user still sees the polish the deleted user created"
    );
    const manis = await api("/manicures", { headers: stayer.headers });
    assert.equal(manis.status, 200, manis.text);
    assert.equal(manis.json.manicures.length, 1);

    if (stayerData.photoUrl) {
      const id = decodeURIComponent(new URL(stayerData.photoUrl).pathname.split("/").pop());
      const photo = await fetch(`${BASE}/images/${encodeURIComponent(id)}`, {
        headers: stayer.headers,
        signal: AbortSignal.timeout(30000),
      });
      assert.equal(photo.status, 200, "the other user's photo blob is still served");
      assert.ok((await photo.arrayBuffer()).byteLength > 0);
    }
  });

  await t.test("shared catalog rows are not deleted or changed", async () => {
    assert.deepEqual(await catalogSnapshot(), catalogBefore);
    assert.deepEqual(await catalogFingerprint(), fingerprintBefore, "a catalog shade, brand or source image changed");
  });

  await t.test("the old id no longer signs in, and signing in again starts an empty account", async () => {
    const stale = await api("/polishes?pageSize=1", { headers: leaver.headers });
    assert.equal(stale.status, 401, "dev bypass: the deleted user id is unknown");
    const again = await api("/account", { method: "DELETE", headers: leaver.headers, body: { confirm: "DELETE" } });
    assert.equal(again.status, 401);

    // What the next real sign-in does: a new app_user row for the same external identity.
    const reborn = await db.query(
      `INSERT INTO app_user (external_id, handle, role) VALUES ($1, $1, 'user') RETURNING user_id::text AS id`,
      [leaver.externalId]
    );
    const rebornId = Number(reborn.rows[0].id);
    createdUserIds.push(rebornId);
    assert.notEqual(rebornId, leaver.id, "user ids are never reused");
    const headers = { Authorization: `Bearer dev:${rebornId}` };

    const collection = await api("/polishes?scope=collection", { headers });
    assert.equal(collection.status, 200, collection.text);
    assert.equal(collection.json.polishes.length, 0, "the new account starts with an empty collection");
    const manis = await api("/manicures", { headers });
    assert.equal(manis.json.manicures.length, 0);
    const looks = await api("/looks", { headers });
    assert.equal(looks.status, 200, looks.text);
    assert.equal(looks.json.looks.length, 0);
    const oldShade = await api(`/polishes/${leaverData.privateShadeId}`, { headers });
    assert.equal(oldShade.status, 404, "the old private shade does not exist for the new account");
  });

  await t.test("an admin merge moves everything the duplicate account held (#705)", async (st) => {
    const duplicate = await createUser(db, "duplicate");
    const kept = await createUser(db, "kept");
    createdUserIds.push(duplicate.id, kept.id);
    const duplicateData = await seedUserData(db, duplicate, seedShadeId, st);
    await seedUserData(db, kept, seedShadeId, st);
    await db.query(`UPDATE app_user SET display_name = 'Dup Licate' WHERE user_id = $1`, [duplicate.id]);
    // Both hold the catalog shade; only the duplicate keeps a photo of it.
    await db.query(
      `DELETE FROM inventory_nail_photo np USING user_inventory_item ui
       WHERE ui.inventory_item_id = np.inventory_item_id AND ui.user_id = $1 AND ui.shade_id = $2`,
      [kept.id, seedShadeId]
    );
    const annotate = (userId, notes, tags, price, currency) =>
      db.query(
        `UPDATE user_inventory_item SET notes = $3, tags = $4, purchase_price = $5, purchase_currency = $6
         WHERE user_id = $1 AND shade_id = $2`,
        [userId, seedShadeId, notes, tags, price, currency]
      );
    await annotate(duplicate.id, "from duplicate", ["a", "b"], 9.5, "EUR");
    await annotate(kept.id, "from kept", ["b", "c"], null, null);
    // A kept account without an external id takes the duplicate's.
    await db.query(`UPDATE app_user SET external_id = NULL WHERE user_id = $1`, [kept.id]);
    const before = counts(await userSnapshot(db, duplicate.id));
    const keptBefore = counts(await userSnapshot(db, kept.id));

    const merged = await api("/users-admin/merge", {
      method: "POST",
      headers: { Authorization: "Bearer dev:2" },
      body: { sourceUserId: duplicate.id, targetUserId: kept.id },
    });
    assert.equal(merged.status, 200, merged.text);

    const after = counts(await userSnapshot(db, kept.id));
    for (const table of ["user_look", "user_shade_barcode", "polish_import_session", "manicure", "capture_session", "private_shades"]) {
      assert.ok(before[table] > 0, `${table} was seeded`);
      assert.equal(after[table], keptBefore[table] + before[table], `${table} moved`);
    }
    assert.equal(after.user_inventory_item, keptBefore.user_inventory_item + before.user_inventory_item - 1, "one shared shade");
    assert.equal(after.look_share, keptBefore.look_share, "the duplicate's share links ended");
    assert.equal(after.wishlist_share, 1);
    const photo = await db.query(
      `SELECT np.image_id::int AS id FROM inventory_nail_photo np JOIN user_inventory_item ui USING (inventory_item_id)
       WHERE ui.user_id = $1 AND ui.shade_id = $2`,
      [kept.id, seedShadeId]
    );
    assert.equal(photo.rows[0]?.id, duplicateData.mergedImageId, "the shared shade's photo moved");
    const shared = await db.query(
      `SELECT notes, tags, purchase_price::text AS price, purchase_currency AS currency
       FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`,
      [kept.id, seedShadeId]
    );
    assert.deepEqual(shared.rows, [
      { notes: "from kept\nfrom duplicate", tags: ["a", "b", "c"], price: "9.50", currency: "EUR" },
    ]);
    const user = await db.query(
      `SELECT display_name AS name, external_id AS "externalId" FROM app_user WHERE user_id = ANY($1::bigint[])`,
      [[duplicate.id, kept.id]]
    );
    assert.deepEqual(user.rows, [{ name: "Dup Licate", externalId: duplicate.externalId }], "one account is left, with the name");

    // The duplicate's photos keep its owner id; the kept account still sees and can use them (#715).
    const manis = await api("/manicures", { headers: kept.headers });
    assert.equal(manis.json.manicures.length, 2);
    for (const mani of manis.json.manicures) {
      assert.match(mani.photoUrl ?? "", /\/api\/images\/v3\./, "every mani photo shows, the merged one included");
    }
    const attach = (user) =>
      api("/manicures", {
        method: "POST",
        headers: user.headers,
        body: { photoImageId: duplicateData.mergedImageId, polishes: [{ shadeId: seedShadeId }] },
      });
    const attached = await attach(kept);
    assert.equal(attached.status, 201, attached.text);
    assert.match(attached.json.photoUrl ?? "", /\/api\/images\/v3\./);
    const stranger = await createUser(db, "stranger");
    createdUserIds.push(stranger.id);
    assert.equal((await attach(stranger)).status, 404, "nobody else can use a merged account's photo");
  });

  await t.test("after a merge, wear stats match the mani log for polishes either account had removed (#765)", async () => {
    const duplicate = await createUser(db, "wear-duplicate");
    const kept = await createUser(db, "wear-kept");
    createdUserIds.push(duplicate.id, kept.id);
    const picked = await db.query(`SELECT shade_id::int AS id FROM shade WHERE status = 'active' ORDER BY shade_id LIMIT 3`);
    const [both, onlyKeptHolds, onlyDuplicateHolds] = picked.rows.map((row) => row.id);
    const send = async (user, method, route, body, status) => {
      const res = await api(route, { method, headers: user.headers, body });
      assert.equal(res.status, status, `${method} ${route} ${res.text}`);
    };
    const own = (user, shadeId) => send(user, "POST", "/polishes", { shadeId: String(shadeId), quantity: 1 }, 201);
    const wear = (user, wornOn, shadeId) => send(user, "POST", "/manicures", { wornOn, polishes: [{ shadeId }] }, 201);
    for (const user of [duplicate, kept]) for (const id of [both, onlyKeptHolds, onlyDuplicateHolds]) await own(user, id);
    await wear(duplicate, "2026-11-01", both);
    await wear(kept, "2026-11-02", both);
    // Worn, then removed from the collection: the mani stays, the row with its count goes.
    await wear(duplicate, "2026-11-03", onlyKeptHolds);
    await send(duplicate, "DELETE", `/polishes/${onlyKeptHolds}`, { confirmed: true }, 200);
    await wear(kept, "2026-11-04", onlyDuplicateHolds);
    await send(kept, "DELETE", `/polishes/${onlyDuplicateHolds}`, { confirmed: true }, 200);

    const merged = await api("/users-admin/merge", {
      method: "POST",
      headers: { Authorization: "Bearer dev:2" },
      body: { sourceUserId: duplicate.id, targetUserId: kept.id },
    });
    assert.equal(merged.status, 200, merged.text);
    const stats = await db.query(
      `SELECT shade_id::int AS id, wear_count AS wears, (last_worn_at AT TIME ZONE 'UTC')::date::text AS last,
              (tried_at AT TIME ZONE 'UTC')::date::text AS tried
       FROM user_inventory_item WHERE user_id = $1 ORDER BY shade_id`,
      [kept.id]
    );
    assert.deepEqual(stats.rows, [
      { id: both, wears: 2, last: "2026-11-02", tried: "2026-11-01" },
      { id: onlyKeptHolds, wears: 1, last: "2026-11-03", tried: "2026-11-03" },
      { id: onlyDuplicateHolds, wears: 1, last: "2026-11-04", tried: "2026-11-04" },
    ]);
  });

  await t.test("a merge adds bottles only when both rows have the same status (#857)", async () => {
    const duplicate = await createUser(db, "bottles-duplicate");
    const kept = await createUser(db, "bottles-kept");
    createdUserIds.push(duplicate.id, kept.id);
    // [duplicate status, bottles, kept status, bottles, expected status, bottles]
    const cases = [
      ["archived", 2, "owned", 1, "owned", 1],
      ["owned", 1, "archived", 2, "owned", 1],
      ["owned", 2, "owned", 1, "owned", 3],
      ["destash", 1, "wishlist", 0, "destash", 1],
    ];
    const shades = await db.query(`SELECT shade_id::int AS id FROM shade ORDER BY shade_id LIMIT $1`, [cases.length]);
    for (const [index, [fromStatus, from, toStatus, to]] of cases.entries()) {
      await db.query(
        `INSERT INTO user_inventory_item (user_id, shade_id, status, quantity) VALUES ($1, $3, $4, $5), ($2, $3, $6, $7)`,
        [duplicate.id, kept.id, shades.rows[index].id, fromStatus, from, toStatus, to]
      );
    }
    const merge = (body) =>
      api("/users-admin/merge", { method: "POST", headers: { Authorization: "Bearer dev:2" }, body });
    assert.equal((await merge(null)).status, 400, "a body of null is a bad request");
    const merged = await merge({ sourceUserId: duplicate.id, targetUserId: kept.id });
    assert.equal(merged.status, 200, merged.text);
    const rows = await db.query(
      `SELECT status, quantity FROM user_inventory_item WHERE user_id = $1 ORDER BY shade_id`,
      [kept.id]
    );
    assert.deepEqual(
      rows.rows,
      cases.map(([, , , , status, quantity]) => ({ status, quantity }))
    );
  });

  await t.test("an admin deletes another person's account from User Management, audited (#1214)", async () => {
    const admin = { id: 2, headers: { Authorization: "Bearer dev:2" } };
    const gone = await createUser(db, "admin-deleted");
    const bystander = await createUser(db, "admin-bystander");
    const activeAdmin = await createUser(db, "active-admin", "admin");
    const staleAdmin = await createUser(db, "stale-admin", "admin");
    createdUserIds.push(gone.id, bystander.id, activeAdmin.id, staleAdmin.id);
    // One account with a stored address and one without: the audit row keeps what there was.
    const goneEmail = `admin-deleted-${RUN_ID}@example.test`;
    await db.query(`UPDATE app_user SET email = $2 WHERE user_id = $1`, [gone.id, goneEmail]);

    const shade = (await db.query(`SELECT shade_id::int AS id FROM shade WHERE status = 'active' ORDER BY shade_id LIMIT 1`)).rows[0].id;
    for (const user of [gone, bystander]) {
      const added = await api("/polishes", { method: "POST", headers: user.headers, body: { shadeId: String(shade), quantity: 1 } });
      assert.equal(added.status, 201, added.text);
    }
    const remove = (as, id, body) => api(`/users-admin/${id}`, { method: "DELETE", headers: as.headers, body });
    const exists = async (id) => (await db.query(`SELECT 1 FROM app_user WHERE user_id = $1`, [id])).rows.length === 1;
    const CONFIRM = { confirm: "DELETE" };

    // Nobody but an admin, and never without the word.
    assert.equal((await remove(gone, bystander.id, CONFIRM)).status, 403, "a regular user is refused");
    for (const body of [undefined, {}, { confirm: "delete" }]) {
      const res = await remove(admin, gone.id, body);
      assert.equal(res.status, 400, res.text);
      assert.equal(res.json.code, "confirmation_required");
    }
    const self = await remove(admin, admin.id, CONFIRM);
    assert.equal(self.status, 409, self.text);
    assert.equal(self.json.code, "cannot_modify_self");

    // A stored admin role: refused while the account is active, whatever is sent.
    for (const body of [CONFIRM, { ...CONFIRM, staleAdminRole: true }]) {
      const res = await remove(admin, activeAdmin.id, body);
      assert.equal(res.status, 403, res.text);
      assert.equal(res.json.code, "admin_account");
    }
    // Suspended first, and then only when the admin says the role is out of date.
    const suspended = await api(`/users-admin/${staleAdmin.id}`, { method: "PATCH", headers: admin.headers, body: { suspended: true } });
    assert.equal(suspended.status, 200, suspended.text);
    const unflagged = await remove(admin, staleAdmin.id, CONFIRM);
    assert.equal(unflagged.status, 403, unflagged.text);
    assert.equal(unflagged.json.code, "admin_account");
    assert.equal(await exists(staleAdmin.id), true);
    const flagged = await remove(admin, staleAdmin.id, { ...CONFIRM, staleAdminRole: true });
    assert.equal(flagged.status, 200, flagged.text);
    assert.equal(await exists(staleAdmin.id), false);

    // The deletion itself.
    const deleted = await remove(admin, gone.id, { ...CONFIRM, note: `e2e ${RUN_ID}` });
    assert.equal(deleted.status, 200, deleted.text);
    assert.deepEqual(deleted.json, { deleted: true, userId: gone.id, mediaPending: 0 });
    assert.equal(await exists(gone.id), false);
    const left = await db.query(
      `SELECT user_id::int AS id, count(*)::int AS rows FROM user_inventory_item WHERE user_id = ANY($1::bigint[]) GROUP BY user_id`,
      [[gone.id, bystander.id]]
    );
    assert.deepEqual(left.rows, [{ id: bystander.id, rows: 1 }], "only the deleted account's collection went");
    assert.equal(await exists(bystander.id), true);
    assert.equal(await exists(activeAdmin.id), true);
    assert.equal(await exists(admin.id), true);
    assert.equal((await api("/polishes?pageSize=1", { headers: gone.headers })).status, 401, "the deleted id no longer signs in");
    assert.equal((await api("/polishes?pageSize=1", { headers: bystander.headers })).status, 200);

    // One audit row per deletion: who, which id, whose account (its stored email), what kind, how much.
    const audit = await db.query(
      `SELECT target_user_id::int AS target, actor_user_id::int AS actor, action, changes, note
       FROM admin_audit_event WHERE action = 'user.delete' AND target_user_id = ANY($1::bigint[]) ORDER BY target_user_id`,
      [[gone.id, staleAdmin.id, activeAdmin.id]]
    );
    assert.deepEqual(
      audit.rows.map((row) => [row.target, row.actor, row.changes.role, row.changes.staleAdminRole ?? null, row.note]),
      [
        [gone.id, admin.id, "user", null, `e2e ${RUN_ID}`],
        [staleAdmin.id, admin.id, "admin", true, null],
      ]
    );
    assert.equal(audit.rows[0].changes.inventoryItems, 1);
    assert.deepEqual(
      audit.rows.map((row) => row.changes.email),
      [goneEmail, null],
      "the stored email, and null for an account that had none"
    );
    assert.ok(!JSON.stringify(audit.rows).includes(EXTERNAL_ID_PREFIX), "the audit rows hold no handle or sign-in id");

    // An earlier try already deleted it.
    assert.equal((await remove(admin, gone.id, CONFIRM)).status, 404);
  });
});
