/**
 * `POST /api/polishes/match-image` against a live local host, with a real image and two users (#989):
 * neither user's private shades, collection or wishlist ever reach the other, in any scope, and a
 * color guessed from a name ranks after every measured one (#848).
 *
 * Users, host and skip rules as in access-control.e2e.test.cjs: `dev:1` and `dev:2` on a host with
 * AUTH_DEV_BYPASS=true, plus the host's Postgres for the shades. Everything made here is removed.
 *
 * Run: node --test tests/match-image.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const USER_A = 1;
const USER_B = 2;
const BRAND = "__TEST__MATCH__";
const RUN_ID = `${process.pid}-${Date.now()}`;
/** A finish only this run's shades have, to rank them without the rest of the collection. */
const FINISH = `e2e-match-${RUN_ID}`;
/** The photo's only color, and one far from it. */
const PHOTO_HEX = "#3FA7D6";
const FAR_HEX = "#7A1F2B";

async function match(userId, body) {
  const response = await fetch(`${BASE}/polishes/match-image`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(userId ? { Authorization: `Bearer dev:${userId}` } : {}) },
    body: JSON.stringify({ limit: 50, perColorLimit: 20, ...body }),
    signal: AbortSignal.timeout(15000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** Every polish in a response, from the flat list and the per-color groups, by id. */
function found(result) {
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const rows = [...result.body.matches, ...result.body.colorMatches.flatMap((group) => group.matches)];
  return new Map(rows.map((row) => [Number(row.polish.id), row]));
}

test("match-image: two users never see each other's private shades or inventory", async (t) => {
  const skipOrFail = (reason) => {
    if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(`E2E_REQUIRE_HOST=true, but ${reason}`);
    t.skip(reason);
  };
  for (const user of [USER_A, USER_B]) {
    const probe = await fetch(`${BASE}/polishes?pageSize=1`, {
      headers: { Authorization: `Bearer dev:${user}` },
      signal: AbortSignal.timeout(5000),
    }).catch((error) => ({ status: error.cause?.code || error.name }));
    if (probe.status !== 200) return skipOrFail(`the host at ${BASE} answered ${probe.status} for dev:${user}`);
  }

  const { Client } = require("pg");
  const db = new Client(pgConfig());
  const ids = [];
  t.after(async () => {
    await deleteTestShades(db, ids)
      .then(() =>
        db.query(
          `DELETE FROM brand b WHERE b.name_canonical = $1 AND NOT EXISTS (SELECT 1 FROM shade s WHERE s.brand_id = b.brand_id)`,
          [BRAND]
        )
      )
      .catch((error) => t.diagnostic(`cleanup failed: ${error.message}`));
    await db.end().catch(() => {});
  });
  await db.connect();

  async function shade(name, { hexColumn = "vendor_hex", hex = PHOTO_HEX, privateTo = null, inventory = null }) {
    const id = await createTestShade(db, {
      brand: BRAND,
      name: `${name} ${RUN_ID}`,
      status: privateTo ? "user_submitted" : "active",
      createdByUserId: privateTo,
    });
    ids.push(id);
    await db.query(`UPDATE shade SET ${hexColumn} = $2, finish = $3 WHERE shade_id = $1`, [id, hex, FINISH]);
    if (inventory) {
      await db.query(
        `INSERT INTO user_inventory_item (user_id, shade_id, status, quantity, notes) VALUES ($1, $2, $3, 1, $4)`,
        [inventory.user, id, inventory.status, `note-${inventory.user}-${RUN_ID}`]
      );
    }
    return id;
  }

  const ownedByA = await shade("Shared, A owns", { inventory: { user: USER_A, status: "owned" } });
  const wishedByA = await shade("Shared, A wants", { inventory: { user: USER_A, status: "wishlist" } });
  const privateA = await shade("Private A", { privateTo: USER_A, inventory: { user: USER_A, status: "owned" } });
  const privateB = await shade("Private B", { privateTo: USER_B, inventory: { user: USER_B, status: "owned" } });
  const privateWishB = await shade("Private B wish", { privateTo: USER_B, inventory: { user: USER_B, status: "wishlist" } });
  const guessedByA = await shade("Guess, A owns", { hexColumn: "name_hex", inventory: { user: USER_A, status: "owned" } });
  const farByA = await shade("Far, A owns", { hex: FAR_HEX, inventory: { user: USER_A, status: "owned" } });

  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: PHOTO_HEX } }).png().toBuffer();
  const image = `data:image/png;base64,${png.toString("base64")}`;
  const seenBy = async (user, body) => found(await match(user, { image, ...body }));
  const has = (seen, expected, label) => {
    for (const [id, visible] of expected) assert.equal(seen.has(id), visible, `${label}: shade ${id}`);
  };

  await t.test("a caller without a sign-in is refused", async () => {
    assert.equal((await match(null, { image })).status, 401);
  });

  await t.test("collection: each user's own, and nobody else's", async () => {
    const a = await seenBy(USER_A, {});
    has(a, [[ownedByA, true], [privateA, true], [wishedByA, false], [privateB, false], [privateWishB, false]], "A owned");
    // A guess ranks last, so it is asked for without the rest of the collection.
    has(await seenBy(USER_A, { finishes: [FINISH] }), [[guessedByA, true]], "A owned, guessed color");
    const b = await seenBy(USER_B, { scope: "owned" });
    has(b, [[privateB, true], [privateWishB, false], [ownedByA, false], [wishedByA, false], [privateA, false], [guessedByA, false]], "B owned");
    has(await seenBy(USER_B, { finishes: [FINISH] }), [[privateB, true], [guessedByA, false], [ownedByA, false]], "B owned, this run");
  });

  await t.test("wishlist: each user's own, and nobody else's", async () => {
    has(await seenBy(USER_A, { scope: "wishlist" }), [[wishedByA, true], [ownedByA, false], [privateWishB, false]], "A wishlist");
    has(await seenBy(USER_B, { scope: "wishlist" }), [[privateWishB, true], [wishedByA, false], [privateA, false]], "B wishlist");
  });

  await t.test("catalog: shared shades for both, private ones only for their owner, no foreign inventory", async () => {
    const a = await seenBy(USER_A, { scope: "catalog" });
    has(a, [[ownedByA, true], [privateA, true], [privateB, false], [privateWishB, false]], "A catalog");
    assert.equal(a.get(ownedByA).polish.status, "owned");

    const b = await match(USER_B, { image, scope: "catalog" });
    const seen = found(b);
    has(seen, [[ownedByA, true], [wishedByA, true], [privateB, true], [privateA, false]], "B catalog");
    for (const id of [ownedByA, wishedByA]) assert.equal(seen.get(id).polish.status ?? null, null, "B sees A's status");
    assert.ok(!JSON.stringify(b.body).includes(`note-${USER_A}-${RUN_ID}`), "B sees A's notes");
  });

  await t.test("a user id in the body changes nothing", async () => {
    const b = await seenBy(USER_B, { userId: USER_A, user_id: USER_A });
    has(b, [[privateB, true], [ownedByA, false], [privateA, false]], "B asking for A");
  });

  await t.test("a color guessed from the name ranks after every measured one", async () => {
    const { body } = await match(USER_A, { image, finishes: [FINISH] });
    // The guess is the photo's exact color, and still comes after the far one that was measured.
    for (const rows of [body.matches, body.colorMatches[0].matches]) {
      const order = rows.map((row) => Number(row.polish.id));
      assert.deepEqual([...order].sort((x, y) => x - y), [ownedByA, privateA, guessedByA, farByA].sort((x, y) => x - y));
      assert.deepEqual(order.slice(-2), [farByA, guessedByA]);
    }
    assert.equal(body.matches.find((row) => Number(row.polish.id) === guessedByA).confidence, "low");
    assert.equal(body.matches.find((row) => Number(row.polish.id) === privateA).confidence, "high");
  });

  await t.test("a photo that cannot be read is refused, and never echoed back", async () => {
    const broken = await match(USER_A, { image: `data:image/png;base64,${Buffer.from("not a photo").toString("base64")}` });
    assert.equal(broken.status, 400);
    const ok = await match(USER_A, { image });
    assert.ok(!JSON.stringify(ok.body).includes(png.toString("base64").slice(0, 40)));
  });
});
