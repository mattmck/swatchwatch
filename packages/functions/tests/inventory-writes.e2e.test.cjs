/**
 * Changes of a polish that must not lose a bottle, a status or the user's own details (#1039, #1071), on a real
 * Postgres through the compiled handlers, like `capture-undo.e2e.test.cjs`. Uses users and shades of its own.
 *
 * Skipped when the database cannot be reached; with E2E_REQUIRE_HOST=true (CI) it fails instead.
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades } = require("./helpers/catalog-barcode.cjs");

const BRAND = "__TEST__WRITES__";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const routes = {};
const originalLoad = Module._load;
const users = {};
const shades = [];
let db;
let closePool = async () => {};
let unavailable = null;
let sequence = 0;

before(async () => {
  db = new Client(pgConfig());
  db.on("error", () => {});
  try {
    await db.connect();
  } catch (error) {
    unavailable = `cannot reach Postgres (${error.message}); set PG* or DATABASE_URL`;
    return;
  }
  Object.assign(process.env, {
    PGHOST: db.host,
    PGPORT: String(db.port),
    PGDATABASE: db.database,
    PGUSER: db.user,
    ...(db.password ? { PGPASSWORD: db.password } : {}),
    AUTH_DEV_BYPASS: "true",
  });
  for (const name of ["REDIS_URL", "REDIS_KEY", "AZURE_STORAGE_CONNECTION"]) delete process.env[name];
  Module._load = function (request, ...rest) {
    if (request !== "@azure/functions") return originalLoad.call(this, request, ...rest);
    return {
      app: { http: (name, options) => (routes[name] = options), storageQueue: () => {}, timer: () => {} },
      output: { storageQueue: (options) => options },
    };
  };
  require("../dist/functions/polishes");
  require("../dist/functions/nail-photos");
  ({ closePool } = require("../dist/lib/db"));
  Module._load = originalLoad;
  for (const name of ["owner", "other"]) {
    const { rows } = await db.query(`INSERT INTO app_user (external_id) VALUES ($1) RETURNING user_id AS id`, [`writes-${name}-${RUN_ID}`]);
    users[name] = Number(rows[0].id);
  }
});

after(async () => {
  Module._load = originalLoad;
  if (!unavailable) {
    const ids = Object.values(users);
    const own = await db.query(`SELECT shade_id AS id FROM shade WHERE created_by_user_id = ANY($1::bigint[])`, [ids]);
    await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [ids]);
    await deleteTestShades(db, [...shades, ...own.rows.map((row) => Number(row.id))]);
    await closePool();
  }
  await db.end().catch(() => {});
});

function dbTest(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(unavailable);
      t.skip(unavailable);
      return;
    }
    await run(t);
  });
}

async function call(route, { user = "owner", method = "POST", params = {}, body } = {}) {
  const response = await routes[route].handler(
    {
      method,
      url: "http://localhost:7071/api/x",
      headers: new Headers({
        authorization: `Bearer dev:${users[user]}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      }),
      params,
      json: async () => body,
      text: async () => JSON.stringify(body ?? null),
    },
    { log: () => {}, warn: () => {}, error: () => {}, extraOutputs: { set: () => {}, get: () => undefined } }
  );
  return { status: response.status, body: response.jsonBody };
}

async function catalogShade() {
  const id = Number(await createTestShade(db, { brand: BRAND, name: `Writes ${RUN_ID} ${++sequence}` }));
  shades.push(id);
  return id;
}
const put = (shadeId, body, user) => call("polishes-mutate", { user, method: "PUT", params: { id: String(shadeId) }, body });
/** Without a `body` as clients from before #1039 send it. */
const remove = (shadeId, body, user = "owner") =>
  call("polishes-mutate", { user, method: "DELETE", params: { id: String(shadeId) }, body });
const read = async (shadeId, user) => (await call("polishes-list", { user, method: "GET", params: { id: String(shadeId) } })).body;
/** The condition a client makes from what it read. */
const asRead = ({ status, quantity, updatedAt }) => {
  const at = new Date(updatedAt).toISOString();
  return status ? { status, quantity, updatedAt: at } : { status: null };
};
async function row(shadeId, user = "owner") {
  const { rows } = await db.query(
    `SELECT status, quantity, notes, rating, tags, size_display AS size FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`,
    [users[user], shadeId]
  );
  return rows[0] ?? null;
}
async function place(shadeId, user) {
  const now = await row(shadeId, user);
  return now && `${now.status}, ${now.quantity}`;
}
async function events(shadeId) {
  const { rows } = await db.query(
    `SELECT event_type AS type FROM inventory_event WHERE user_id = $1 AND shade_id = $2 ORDER BY inventory_event_id`,
    [users.owner, shadeId]
  );
  return rows.map(({ type }) => type);
}

dbTest("of two writers that read the same polish, one writes and the other is told", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 1 });
  const expected = asRead(await read(shadeId));
  const answers = await Promise.all([
    put(shadeId, { status: "owned", quantity: 2, expected }),
    put(shadeId, { status: "archived", expected }),
  ]);
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
  const refused = answers.find(({ status }) => status === 409);
  assert.equal(refused.body.code, "polish_changed");
  // The answer carries the polish as the other writer left it, enough to try again from.
  assert.equal(`${refused.body.polish.status}, ${refused.body.polish.quantity}`, await place(shadeId));
  const again = await put(shadeId, { status: "owned", quantity: 7, expected: asRead(refused.body.polish) });
  assert.equal(again.status, 200);
  assert.equal(await place(shadeId), "owned, 7");
});

dbTest("of two first adds, one makes the row and the other is told", async () => {
  for (let round = 0; round < 5; round += 1) {
    const shadeId = await catalogShade();
    const expected = asRead(await read(shadeId));
    assert.deepEqual(expected, { status: null });
    const answers = await Promise.all([
      put(shadeId, { status: "owned", quantity: 3, expected }),
      put(shadeId, { status: "wishlist", expected }),
    ]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    const won = answers.findIndex(({ status }) => status === 200);
    assert.equal(await place(shadeId), won === 0 ? "owned, 3" : "wishlist, 0");
  }
});

dbTest("each part of the condition holds by itself, for a delete too", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 2 });
  const before = asRead(await read(shadeId));
  await new Promise((resolve) => setTimeout(resolve, 5));
  await put(shadeId, { notes: "from Angela" });
  for (const expected of [
    before,
    { status: "wishlist" },
    { status: null },
    { status: "owned", quantity: 1 },
    { status: "owned", updatedAt: before.updatedAt },
  ]) {
    assert.equal((await put(shadeId, { quantity: 9, expected })).status, 409, JSON.stringify(expected));
    const refused = await remove(shadeId, { confirmed: true, expected });
    assert.deepEqual([refused.status, refused.body.code, refused.body.polish.notes], [409, "polish_changed", "from Angela"]);
  }
  assert.equal(await place(shadeId), "owned, 2");
  // What holds is written; without a condition it is as before.
  assert.equal((await put(shadeId, { quantity: 3, expected: { status: "owned", quantity: 2 } })).status, 200);
  assert.equal((await put(shadeId, { quantity: 4 })).status, 200);
  assert.equal(await place(shadeId), "owned, 4");
});

dbTest("a condition that is not one is refused, and another user's polish is not told", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 2, notes: "mine" });
  for (const expected of ["owned", [], {}, { quantity: 1 }, { status: "gone" }, { status: "owned", quantity: -1 }, { status: "owned", updatedAt: "yesterday" }]) {
    assert.equal((await put(shadeId, { quantity: 1, expected })).status, 400, JSON.stringify(expected));
  }
  for (const body of [{ expected: { quantity: 1 } }, { expected: { status: "owned", quantity: "x" } }, { confirmed: "maybe" }]) {
    assert.equal((await remove(shadeId, body)).status, 400, JSON.stringify(body));
  }
  const refused = await put(shadeId, { status: "wishlist", expected: { status: "owned", quantity: 2 } }, "other");
  assert.equal(refused.status, 409);
  assert.deepEqual([refused.body.polish.status, refused.body.polish.notes], [null, null]);
  assert.equal((await remove(shadeId, { confirmed: true }, "other")).status, 404);
  assert.equal(await place(shadeId), "owned, 2");
});

dbTest("a condition that does not hold tells nothing about another user's private polish", async () => {
  const name = `Secret ${RUN_ID}`;
  const secret = Number(await createTestShade(db, { brand: BRAND, name, status: "user_submitted", createdByUserId: users.other }));
  shades.push(secret);
  const expected = { status: "owned" };
  for (const answer of [
    await remove(secret, { expected }),
    await remove(secret, { offWishlist: true, expected }),
    await put(secret, { status: "owned", expected }),
    await put(secret, { status: "owned", brand: BRAND, name: `Mine ${RUN_ID}`, expected }),
  ]) {
    assert.equal(answer.status, 404);
    assert.ok(!JSON.stringify(answer.body).includes(name));
  }
});

dbTest("Undo of an archive puts back every bottle and leaves no event, once", async () => {
  const shadeId = await catalogShade();
  for (const [from, archive] of [
    [{ status: "owned", quantity: 3 }, { status: "archived" }],
    [{ status: "owned", quantity: 1 }, { status: "archived", quantity: 0 }],
    [{ status: "owned", quantity: 4 }, { status: "archived", quantity: 0, archiveReason: "decluttered" }],
    [{ status: "destash", quantity: 2 }, { status: "archived" }],
  ]) {
    const there = `${from.status}, ${from.quantity}`;
    await put(shadeId, from);
    await put(shadeId, archive);
    // The other reason, tapped in the toast first.
    await put(shadeId, { status: "archived", archiveReason: "decluttered" });
    assert.deepEqual(await events(shadeId), ["decluttered"]);
    // What pages from before this rule send; the server knows better.
    const undone = await put(shadeId, { status: "owned", quantity: 1, undoArchive: true });
    assert.equal(`${undone.body.status}, ${undone.body.quantity}`, there);
    assert.equal(await place(shadeId), there);
    assert.deepEqual(await events(shadeId), []);
    // Its answer was lost, and the count was changed since.
    await put(shadeId, { quantity: 9 });
    assert.equal((await put(shadeId, { status: "owned", quantity: 1, undoArchive: true })).status, 200);
    assert.equal(await place(shadeId), `${from.status}, 9`);
  }
  await remove(shadeId);
  assert.equal((await put(shadeId, { status: "owned", quantity: 1, undoArchive: true })).status, 404);
  assert.equal(await row(shadeId), null);
});

const OWN = { notes: "Wedding polish", rating: 5, tags: ["fave"], size: "15 ml" };

dbTest("off the wishlist, a polish is where it was before, with everything on it", async () => {
  for (const [status, quantity] of [["archived", 3], ["destash", 2], ["owned", 4]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status, quantity, ...OWN });
    const before = await events(shadeId);
    await put(shadeId, { status: "wishlist" });
    const off = await remove(shadeId, { offWishlist: true, expected: { status: "wishlist" } });
    assert.equal(off.status, 200);
    assert.deepEqual([off.body.polish.status, off.body.polish.quantity, off.body.polish.notes], [status, quantity, OWN.notes]);
    assert.deepEqual(await row(shadeId), { status, quantity, ...OWN });
    assert.deepEqual(await events(shadeId), before);
    // Sent again after a lost answer: it is not on the wishlist, so nothing more happens.
    assert.equal((await remove(shadeId, { offWishlist: true })).status, 409);
    assert.equal(await place(shadeId), `${status}, ${quantity}`);
  }
});

/** The caller's photo through the real route; only the blob storage is a stand-in. */
async function photo(method, shadeId, user = "owner") {
  const sharp = require("sharp");
  const blobs = require("../dist/lib/blob-storage");
  const real = { ...blobs };
  const connection = process.env.AZURE_STORAGE_CONNECTION;
  blobs.uploadBytesToBlob = async ({ containerName, blobName }) => `https://blob.invalid/${containerName}/${blobName}`;
  blobs.deleteBlobFromStorageUrl = async () => true;
  process.env.AZURE_STORAGE_CONNECTION = "stand-in";
  try {
    const { rows } = await db.query(`SELECT inventory_item_id AS id FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [users.owner, shadeId]);
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c81e5a" } }).jpeg().toBuffer();
    const bytes = Buffer.from(JSON.stringify({ image: `data:image/jpeg;base64,${jpeg.toString("base64")}` }));
    const response = await routes["inventory-nail-photo"].handler(
      {
        method,
        url: "http://localhost:7071/api/x",
        headers: new Headers({ authorization: `Bearer dev:${users[user]}`, "content-type": "application/json", "content-length": String(bytes.length) }),
        params: { inventoryItemId: String(rows[0].id) },
        body: new Blob([bytes]).stream(),
      },
      { log: () => {}, warn: () => {}, error: () => {} }
    );
    return response.status;
  } finally {
    blobs.uploadBytesToBlob = real.uploadBytesToBlob;
    blobs.deleteBlobFromStorageUrl = real.deleteBlobFromStorageUrl;
    if (connection === undefined) delete process.env.AZURE_STORAGE_CONNECTION;
    else process.env.AZURE_STORAGE_CONNECTION = connection;
  }
}
const photoOf = async (shadeId) =>
  (
    await db.query(
      `SELECT p.image_id::text AS id FROM inventory_nail_photo p JOIN user_inventory_item ui USING (inventory_item_id)
       JOIN image_asset ia ON ia.image_id = p.image_id WHERE ui.user_id = $1 AND ui.shade_id = $2`,
      [users.owner, shadeId]
    )
  ).rows[0]?.id;

dbTest("a yes to deleting a photo is no yes to the one that replaced it, was added or removed since", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist", notes: "x" });
  const confirm = async (expected) => {
    const answer = await remove(shadeId, { offWishlist: true, confirmed: true, expected });
    return [answer.status, answer.body.code];
  };
  for (const [what, method, status] of [
    ["added", "PUT", 201],
    ["replaced", "PUT", 200],
    ["removed", "DELETE", 204],
  ]) {
    const asked = asRead(await read(shadeId));
    assert.equal((await remove(shadeId, { offWishlist: true, expected: asked })).body.code, "polish_has_details");
    const before = await photoOf(shadeId);
    assert.equal(await photo(method, shadeId, "other"), 404);
    assert.deepEqual(asRead(await read(shadeId)), asked, "another user's try changes nothing");
    assert.equal(await photo(method, shadeId), status);
    const after = await photoOf(shadeId);
    assert.notEqual(after, before);
    assert.deepEqual(await confirm(asked), [409, "polish_changed"], what);
    assert.equal(await photoOf(shadeId), after, "the photo is as the other request left it");
    assert.equal(await place(shadeId), "wishlist, 0");
  }
  // A row written at the very moment the photo's transaction began, or after it: the photo still makes it later.
  await db.query(`UPDATE user_inventory_item SET updated_at = now() + interval '1 minute' WHERE user_id = $1 AND shade_id = $2`, [users.owner, shadeId]);
  const ahead = asRead(await read(shadeId));
  await photo("PUT", shadeId);
  assert.equal(Date.parse(asRead(await read(shadeId)).updatedAt) - Date.parse(ahead.updatedAt), 1);
  assert.deepEqual(await confirm(ahead), [409, "polish_changed"]);
  // Asked again, about what is there now.
  assert.deepEqual(await confirm(asRead(await read(shadeId))), [200, undefined]);
  assert.equal(await row(shadeId), null);
});

dbTest("off the wishlist, a polish that was nowhere before goes only after a question that names what is on it", async () => {
  for (const [own, details] of [
    [OWN, ["rating", "notes", "tags", "size"]],
    [{ purchasePrice: 9, purchaseDate: "2026-02-01" }, ["price", "dates"]],
    [{ triedAt: "2026-02-01" }, ["tried"]],
  ]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "wishlist", ...own });
    const asks = await remove(shadeId, { offWishlist: true });
    assert.deepEqual([asks.status, asks.body.code, asks.body.details], [409, "polish_has_details", details]);
    assert.equal(await place(shadeId), "wishlist, 0");
    const off = await remove(shadeId, { offWishlist: true, confirmed: true });
    assert.deepEqual([off.status, off.body.polish.status], [200, null]);
    assert.equal(await row(shadeId), null);
  }
  // A nail photo, which the page cannot see on the row, and a wear.
  const seen = await catalogShade();
  await put(seen, { status: "wishlist" });
  const { rows } = await db.query(`SELECT inventory_item_id AS id FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [users.owner, seen]);
  const image = await db.query(
    `INSERT INTO image_asset (owner_type, owner_id, storage_url, checksum_sha256) VALUES ('user', $1, $2, $3) RETURNING image_id AS id`,
    [users.owner, `https://blob.invalid/nail-photos/${RUN_ID}.jpg`, RUN_ID]
  );
  await db.query(`INSERT INTO inventory_nail_photo (inventory_item_id, image_id, content_type) VALUES ($1, $2, 'image/jpeg')`, [rows[0].id, image.rows[0].id]);
  await db.query(
    `INSERT INTO inventory_event (inventory_item_id, user_id, shade_id, event_type) VALUES ($1, $2, $3, 'used')`,
    [rows[0].id, users.owner, seen]
  );
  assert.deepEqual((await remove(seen, { offWishlist: true })).body.details, ["photo", "worn"]);
  await db.query(`DELETE FROM image_asset WHERE image_id = $1`, [image.rows[0].id]);

  // One that went on the wishlist before this was recorded, and was used up earlier.
  const usedUp = await catalogShade();
  await put(usedUp, { status: "owned", quantity: 1 });
  await put(usedUp, { status: "archived" });
  await put(usedUp, { status: "wishlist" });
  await db.query(`DELETE FROM inventory_event WHERE event_type = 'wishlisted' AND shade_id = $1`, [usedUp]);
  await remove(usedUp, { offWishlist: true });
  assert.equal(await place(usedUp), "archived, 1", "its archive record says where it was");

  // One the user had once, removed, and only wished for since: its old history stays without a row.
  await remove(usedUp, { confirmed: true });
  await put(usedUp, { status: "wishlist" });
  await remove(usedUp, { offWishlist: true });
  assert.equal(await row(usedUp), null);
  assert.deepEqual(await events(usedUp), ["used_up"]);
  // Nor does the wishlist of a removed polish say where a new one came from.
  await put(usedUp, { status: "owned", quantity: 2 });
  await put(usedUp, { status: "wishlist" });
  await remove(usedUp, { confirmed: true });
  await put(usedUp, { status: "wishlist" });
  await remove(usedUp, { offWishlist: true });
  assert.equal(await row(usedUp), null);

  const bare = await catalogShade();
  await put(bare, { status: "wishlist" });
  const off = await remove(bare, { offWishlist: true });
  assert.deepEqual([off.status, off.body.polish.status], [200, null]);
  assert.equal(await row(bare), null);
});

dbTest("out of the wishlist or the archive a polish has one bottle, unless a new number is typed", async () => {
  for (const from of ["archived", "wishlist"]) {
    for (const to of ["owned", "destash"]) {
      for (const [sent, after] of [
        [{}, 1],
        // What a client that writes from its row sends: the number the row kept.
        [{ quantity: 3 }, 1],
        [{ quantity: 2 }, 2],
      ]) {
        const shadeId = await catalogShade();
        await put(shadeId, { status: from, quantity: 3 });
        await put(shadeId, { status: to, ...sent });
        assert.equal(await place(shadeId), `${to}, ${after}`, `${from} ${JSON.stringify(sent)}`);
      }
    }
  }
  // The edit form shows the number it saves, so there three is three.
  const typed = await catalogShade();
  await put(typed, { status: "archived", quantity: 3 });
  await put(typed, { status: "owned", quantity: 3, quantityTyped: true });
  assert.equal(await place(typed), "owned, 3");
  assert.equal((await put(typed, { quantity: 3, quantityTyped: "yes" })).status, 400);
  // Archived with three, Rebuy, "I own it".
  const shadeId = await catalogShade();
  await put(shadeId, { status: "owned", quantity: 3 });
  await put(shadeId, { status: "archived" });
  await put(shadeId, { status: "wishlist" });
  await put(shadeId, { status: "owned", quantity: 3 });
  assert.equal(await place(shadeId), "owned, 1");
  // Between owned and Destash the bottles stay.
  await put(shadeId, { quantity: 4 });
  await put(shadeId, { status: "destash", quantity: 4 });
  await put(shadeId, { status: "owned" });
  assert.equal(await place(shadeId), "owned, 4");
});

dbTest("the Undo of an archive from the wishlist is not where the polish came from", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist" });
  await put(shadeId, { status: "archived", archiveReason: "decluttered" });
  await put(shadeId, { status: "owned", quantity: 1, undoArchive: true });
  assert.equal(await place(shadeId), "wishlist, 0");
  assert.deepEqual(await events(shadeId), []);
  assert.equal((await remove(shadeId, { offWishlist: true })).body.polish.status, null);
  assert.equal(await row(shadeId), null, "it was never the user's");
});

dbTest("the Undo of an add from the wishlist is not where the polish came from", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist" });
  await put(shadeId, { status: "owned", quantity: 1 });
  await put(shadeId, { status: "wishlist", quantity: 0, undoAdd: true });
  await remove(shadeId, { offWishlist: true });
  assert.equal(await row(shadeId), null, "it was on no list before the wishlist, so it is on none now");
  assert.equal((await put(shadeId, { status: "owned", undoAdd: "yes" })).status, 400);
});

dbTest("the Undo of a move out of the archive keeps the archive there was, its reason and its own Undo (#1133)", async () => {
  for (const to of ["owned", "destash"]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 3, notes: "mine" });
    await put(shadeId, { status: "archived", archiveReason: "decluttered" });
    const moved = (await put(shadeId, { status: to })).body;
    assert.equal(await place(shadeId), `${to}, 1`);
    const back = { status: "archived", quantity: 3, undoAdd: true, expected: asRead(moved) };
    assert.equal((await put(shadeId, back, "other")).status, 409, "somebody else's row is not the one that was read");
    assert.equal(await place(shadeId), `${to}, 1`);
    assert.equal(await row(shadeId, "other"), null);
    assert.equal((await put(shadeId, back)).status, 200);
    assert.deepEqual([await place(shadeId), await events(shadeId)], ["archived, 3", ["decluttered"]]);
    assert.equal((await put(shadeId, back)).status, 409, "sent twice");
    await put(shadeId, { status: "owned", undoArchive: true });
    assert.deepEqual([await place(shadeId), await events(shadeId)], ["owned, 3", []]);
    // A reason that is sent is recorded all the same.
    await put(shadeId, { status: "archived", archiveReason: "used_up", undoAdd: true });
    assert.deepEqual(await events(shadeId), ["used_up"]);
  }
});

dbTest("archived with no bottles and nothing written, then wishlisted elsewhere: the ♡ off keeps the archive record", async () => {
  // It looks bare: only the API knows that it was archived. With what the move to the wishlist records, and without.
  for (const recorded of [true, false]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "owned", quantity: 1 });
    await put(shadeId, { status: "archived", quantity: 0 });
    await put(shadeId, { status: "wishlist" });
    if (!recorded) await db.query(`DELETE FROM inventory_event WHERE event_type = 'wishlisted' AND shade_id = $1`, [shadeId]);
    // The body of the Expo app.
    const off = await remove(shadeId, { offWishlist: true });
    assert.deepEqual([off.status, off.body.polish.status], [200, "archived"]);
    assert.equal(await place(shadeId), "archived, 0");
    assert.deepEqual(await events(shadeId), ["used_up"]);
  }
});

dbTest("a color a user picked is never called the brand's, and gives way to a vendor's (#1039)", async () => {
  const { approveShade } = require("../dist/lib/shade-review");
  const { promoteManualLabel, demoteShadeVendorHex, planIngestedVendorHex, ingestedVendorHexSetSql, ingestedVendorHexParams, SHADE_VENDOR_HEX_COLUMNS } =
    require("../dist/lib/vendor-hex");
  const { transaction } = require("../dist/lib/db");
  const [ANY, MINE, BRANDS] = ["#112233", "#2A9D8F", "#C2185B"];
  const made = await call("polishes-create", { body: { brand: BRAND, name: `Picked ${RUN_ID}`, color: "teal", vendorHex: ANY } });
  assert.equal(made.status, 201);
  const id = Number(made.body.id);
  shades.push(id);
  const source = async () => (await db.query(`SELECT vendor_hex AS hex, vendor_hex_source AS source FROM shade WHERE shade_id = $1`, [id])).rows[0];
  assert.deepEqual(await source(), { hex: ANY, source: "user" });
  assert.equal((await put(id, { vendorHex: MINE })).body.vendorHexPicked, true);
  // Approved as it is: everybody is told whose color it is.
  await transaction((client) => approveShade(client, id, { note: null }, users.other));
  assert.deepEqual(await source(), { hex: MINE, source: "user" });
  for (const user of ["owner", "other"]) {
    const seen = await read(id, user);
    assert.deepEqual([seen.vendorHexPicked, seen.ownSubmitted], [true, false]);
  }
  // Promoting a label and undoing it gives the pick back as what it was.
  const label = await db.query(
    `INSERT INTO color_training_sample (shade_id, source_type, hex, training_status) VALUES ($1, 'manual', '#ABCDEF', 'approved') RETURNING training_sample_id AS id`,
    [id]
  );
  await transaction((client) => promoteManualLabel(client, label.rows[0].id, users.other));
  assert.deepEqual(await source(), { hex: "#ABCDEF", source: "manual_label" });
  // Not the user's pick any more, and not the brand's word either: everybody is told (#1132), but not who did it.
  for (const user of ["owner", "other"]) {
    const seen = await read(id, user);
    assert.deepEqual([seen.vendorHexPicked, seen.vendorHexChecked], [false, true]);
    assert.ok(!Object.keys(seen).some((key) => /vendorHex(Source|SetBy|SetAt|Previous|LabelId)/.test(key)));
  }
  await transaction((client) => demoteShadeVendorHex(client, id, users.other));
  assert.deepEqual(await source(), { hex: MINE, source: "user" });
  assert.equal((await read(id)).vendorHexChecked, false);
  await db.query(`DELETE FROM color_training_sample WHERE training_sample_id = $1`, [label.rows[0].id]);
  await db.query(`DELETE FROM admin_audit_event WHERE actor_user_id = $1`, [users.other]);
  // A shop that only fills what is empty.
  const { rows } = await db.query(`SELECT ${SHADE_VENDOR_HEX_COLUMNS} FROM shade WHERE shade_id = $1`, [id]);
  const plan = planIngestedVendorHex(rows[0], BRANDS, false);
  await db.query(`UPDATE shade SET ${ingestedVendorHexSetSql("$2", 3)} WHERE shade_id = $1`, [id, plan.vendorHex, ...ingestedVendorHexParams(plan)]);
  assert.deepEqual(await source(), { hex: BRANDS, source: "vendor" });
});

dbTest("a color an admin types in shade review counts as checked, and one left as it was does not (#1158)", async () => {
  const { approveShade } = require("../dist/lib/shade-review");
  const { promoteManualLabel, demoteShadeVendorHex, planIngestedVendorHex, ingestedVendorHexSetSql, ingestedVendorHexParams, SHADE_VENDOR_HEX_COLUMNS } =
    require("../dist/lib/vendor-hex");
  const { transaction } = require("../dist/lib/db");
  const [MINE, TYPED, BRANDS] = ["#2A9D8F", "#C2185B", "#445566"];
  const submit = async (name, body = {}) => {
    const made = await call("polishes-create", { body: { brand: BRAND, name: `${name} ${RUN_ID}`, color: "teal", ...body } });
    assert.equal(made.status, 201);
    shades.push(Number(made.body.id));
    return Number(made.body.id);
  };
  const approve = (id, vendorHex) => transaction((client) => approveShade(client, id, { vendorHex, note: null }, users.other));
  const stored = async (id) => {
    const { rows } = await db.query(
      `SELECT ${SHADE_VENDOR_HEX_COLUMNS}, vendor_hex_set_by_user_id::int AS by, vendor_hex_label_id AS label FROM shade WHERE shade_id = $1`,
      [id]
    );
    return rows[0];
  };
  const audits = async (id) =>
    (await db.query(`SELECT action, changes FROM admin_audit_event WHERE changes->>'shadeId' = $1 ORDER BY admin_audit_event_id`, [String(id)])).rows;

  try {
    const id = await submit("Typed", { vendorHex: MINE });
    await approve(id, TYPED);
    const checked = { vendorHex: TYPED, vendorHexSource: "manual_label", vendorHexPrevious: MINE, by: users.other, label: null };
    assert.deepEqual(await stored(id), checked);
    for (const user of ["owner", "other"]) {
      const seen = await read(id, user);
      assert.deepEqual([seen.vendorHex, seen.vendorHexPicked, seen.vendorHexChecked], [TYPED, false, true]);
    }
    assert.deepEqual(await audits(id), [
      {
        action: "shade.vendor_hex_promote",
        changes: {
          shadeId: String(id),
          labelId: null,
          vendorHex: { from: MINE, to: TYPED },
          vendorHexSource: { from: "user", to: "manual_label" },
        },
      },
    ]);

    // A store that overwrites what it finds does not replace it.
    const plan = planIngestedVendorHex(await stored(id), BRANDS, true);
    await db.query(`UPDATE shade SET ${ingestedVendorHexSetSql("$2", 3)} WHERE shade_id = $1`, [id, plan.vendorHex, ...ingestedVendorHexParams(plan)]);
    assert.deepEqual(await stored(id), { ...checked, vendorHexPrevious: BRANDS });
    // Undo in Hex Labeling gives back what the store says by now.
    await transaction((client) => demoteShadeVendorHex(client, id, users.other));
    assert.deepEqual(await stored(id), { vendorHex: BRANDS, vendorHexSource: "vendor", vendorHexPrevious: null, by: null, label: null });

    // Undo gives the submitter's color back as theirs, and leaves a second color alone that no label gave.
    const undone = await submit("Typed, undone", { vendorHex: MINE });
    await approve(undone, TYPED);
    await db.query(`INSERT INTO shade_extra_color (shade_id, position, hex, role) VALUES ($1, 1, '#FFFFFF', 'warm')`, [undone]);
    await transaction((client) => demoteShadeVendorHex(client, undone, users.other));
    assert.deepEqual([(await stored(undone)).vendorHex, (await stored(undone)).vendorHexSource], [MINE, "user"]);
    assert.equal((await db.query(`SELECT hex FROM shade_extra_color WHERE shade_id = $1`, [undone])).rows[0]?.hex, "#FFFFFF");

    // A label promoted over the typed color and deleted since: Undo takes back its second color, not one a merge brought.
    for (const [labeled, merged] of [["#FFFFFF", null], [null, "#C0E0F0"], ["#FFFFFF", "#C0E0F0"]]) {
      const shade = await submit(`Typed, labeled ${labeled} ${merged}`, { vendorHex: MINE, finishes: ["thermal"] });
      await approve(shade, TYPED);
      if (merged) await db.query(`INSERT INTO shade_extra_color (shade_id, position, hex, role) VALUES ($1, 1, $2, 'cold')`, [shade, merged]);
      const label = await db.query(
        `INSERT INTO color_training_sample (shade_id, source_type, hex, training_status, label_meta)
         VALUES ($1, 'manual', '#50244C', 'approved', $2) RETURNING training_sample_id AS id`,
        [shade, JSON.stringify(labeled ? { extraColor: { hex: labeled, role: "warm" } } : {})]
      );
      const extra = async () => (await db.query(`SELECT hex FROM shade_extra_color WHERE shade_id = $1`, [shade])).rows[0]?.hex ?? null;
      assert.equal((await transaction((client) => promoteManualLabel(client, label.rows[0].id, users.other))).ok, true);
      assert.equal(await extra(), labeled ?? merged);
      await db.query(`DELETE FROM color_training_sample WHERE training_sample_id = $1`, [label.rows[0].id]);
      await transaction((client) => demoteShadeVendorHex(client, shade, users.other));
      assert.deepEqual([(await stored(shade)).vendorHex, (await stored(shade)).vendorHexSource, await extra()], [MINE, "user", merged]);
    }

    // The same color sent again, whatever its spelling, is nobody's check.
    const same = await submit("Same", { vendorHex: MINE });
    await db.query(`UPDATE shade SET vendor_hex = lower(vendor_hex) WHERE shade_id = $1`, [same]);
    await approve(same, MINE);
    assert.deepEqual(await stored(same), {
      vendorHex: MINE.toLowerCase(), vendorHexSource: "user", vendorHexPrevious: null, by: null, label: null,
    });
    assert.deepEqual(await audits(same), []);

    // One that had no color, and one whose color the admin takes away.
    const bare = await submit("Bare");
    await approve(bare, TYPED);
    assert.deepEqual(await stored(bare), { ...checked, vendorHexPrevious: null });
    const cleared = await submit("Cleared", { vendorHex: MINE });
    await approve(cleared, null);
    assert.deepEqual(await stored(cleared), { vendorHex: null, vendorHexSource: null, vendorHexPrevious: null, by: null, label: null });
  } finally {
    await db.query(`DELETE FROM admin_audit_event WHERE actor_user_id = $1`, [users.other]);
  }
});

dbTest("a delete takes the user's details only when it says that they were asked", async () => {
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist", ...OWN });
  const refused = await remove(shadeId);
  assert.deepEqual([refused.status, refused.body.code], [409, "polish_has_details"]);
  assert.deepEqual(await row(shadeId), { status: "wishlist", quantity: 0, ...OWN });
  // The caller's own details only: to another user the polish is just not on their list.
  assert.equal((await remove(shadeId, undefined, "other")).status, 404);
  assert.equal((await remove(shadeId, { offWishlist: true }, "other")).status, 404);
  assert.equal((await remove(shadeId, { confirmed: true })).status, 200);
  assert.equal(await row(shadeId), null);
  // One with nothing on it goes without a question, as before.
  await put(shadeId, { status: "owned", quantity: 2 });
  assert.equal((await remove(shadeId)).status, 200);
  assert.equal(await row(shadeId), null);
});

dbTest("a delete without a body takes no wishlist polish that was somewhere before", async () => {
  // How a page or app from before #1071 switches the ♡ off.
  for (const [status, quantity] of [["archived", 0], ["owned", 3], ["destash", 1]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status, quantity, ...(status === "archived" ? { archiveReason: "used_up" } : {}) });
    await put(shadeId, { status: "wishlist" });
    const refused = await remove(shadeId);
    assert.deepEqual([refused.status, refused.body.code, refused.body.details], [409, "polish_has_details", []], status);
    assert.equal(await place(shadeId), `wishlist, ${quantity}`);
    assert.equal((await remove(shadeId, { offWishlist: true })).status, 200);
    assert.equal(await place(shadeId), `${status}, ${quantity}`);
  }
});

dbTest("an emptied text is no detail: nothing is asked about, and the polish goes", async () => {
  // How the Expo app clears a note.
  for (const emptied of [{ notes: "" }, { notes: " \n\t " }, { size: "" }, { purchaseCurrency: "USD" }]) {
    for (const body of [undefined, { offWishlist: true }]) {
      const shadeId = await catalogShade();
      await put(shadeId, { status: "wishlist", notes: "for spring", size: "15 ml" });
      await put(shadeId, { notes: null, size: null });
      await put(shadeId, emptied);
      const off = await remove(shadeId, body);
      assert.equal(off.status, 200, `${JSON.stringify(emptied)} ${JSON.stringify(off.body)}`);
      assert.equal(await row(shadeId), null);
    }
  }
  for (const tags of [[], [""], ["  "]]) {
    const shadeId = await catalogShade();
    await put(shadeId, { status: "wishlist" });
    await db.query(`UPDATE user_inventory_item SET tags = $3 WHERE user_id = $1 AND shade_id = $2`, [users.owner, shadeId, tags]);
    assert.equal((await remove(shadeId, { offWishlist: true })).status, 200, JSON.stringify(tags));
  }
  // One text among empty ones still counts.
  const shadeId = await catalogShade();
  await put(shadeId, { status: "wishlist", notes: "", tags: ["", "fave"] });
  assert.deepEqual((await remove(shadeId, { offWishlist: true })).body.details, ["tags"]);
});

dbTest("the refusal of a plain delete is true, and says what to do", async () => {
  const OWN_DETAILS = "This polish has your own notes, rating or other details on it, so it was not removed.";
  const noted = await catalogShade();
  await put(noted, { status: "wishlist", notes: "for spring" });
  assert.equal((await remove(noted)).body.error, OWN_DETAILS);
  const bare = await catalogShade();
  await put(bare, { status: "owned", quantity: 1 });
  await put(bare, { status: "wishlist" });
  const refused = await remove(bare);
  assert.deepEqual([refused.status, refused.body.details], [409, []]);
  assert.match(refused.body.error, /^This polish was in your collection, Destash or archive before it went on the wishlist, so it was not deleted\./);
  assert.match(refused.body.error, /take it off the wishlist to put it back where it was\.$/);
  // With something on it as well, that is the reason.
  await put(bare, { rating: 4 });
  assert.equal((await remove(bare)).body.error, OWN_DETAILS);
});

// What the add forms ask before they offer another bottle (#1127): the same lookup as the add itself.
dbTest("the polish held under a brand and a name is the one an add by name would add to", async () => {
  const brand = `${BRAND} ${RUN_ID} Held`;
  const { rows } = await db.query(`INSERT INTO brand (name_canonical) VALUES ($1) RETURNING brand_id AS id`, [brand]);
  await db.query(`INSERT INTO brand_alias (brand_id, alias) VALUES ($1, $2)`, [rows[0].id, `${brand} Nails`]);
  const shade = async (name, finishes) => {
    const created = await db.query(
      `INSERT INTO shade (brand_id, shade_name_canonical, finishes, status) VALUES ($1, $2, $3::text[], 'active') RETURNING shade_id AS id`,
      [rows[0].id, name, finishes]
    );
    shades.push(Number(created.rows[0].id));
    return Number(created.rows[0].id);
  };
  const held = async (query, user = "owner") => {
    const url = `http://localhost:7071/api/polishes-held?${new URLSearchParams(query)}`;
    const response = await routes["polishes-held"].handler(
      { method: "GET", url, headers: new Headers({ authorization: `Bearer dev:${users[user]}` }), params: {} },
      { log: () => {}, warn: () => {}, error: () => {} }
    );
    return { status: response.status, id: response.jsonBody?.polish?.shadeId ?? null, polish: response.jsonBody?.polish };
  };

  const red = await shade("Big Red?", ["creme"]);
  await put(red, { status: "owned", quantity: 2 });
  assert.equal((await held({ brand: `${brand} nails`, name: "big red" })).id, String(red), "another spelling of the brand");
  assert.equal((await held({ brand, name: "Big Red", finishes: "creme,shimmer" })).polish.status, "owned");
  assert.equal((await held({ brand, name: "Big Red", finishes: "matte" })).id, null, "another finish");
  assert.equal((await held({ brand, name: "Big Red", finish: "matte" })).id, null, "another finish, named the old way");
  assert.equal((await held({ brand, name: "Big Red" }, "other")).id, null, "another user's list");

  // Two on the list with the name: only a finish can say which, also when one of them is not owned.
  const twin = await shade("Twin", ["creme"]);
  const other = await shade("Twin!", ["glitter"]);
  await put(twin, { status: "owned" });
  await put(other, { status: "wishlist" });
  assert.equal((await held({ brand, name: "twin" })).id, null, "two matches are none");
  assert.equal((await held({ brand, name: "twin", finishes: "glitter" })).polish.status, "wishlist");

  assert.equal((await held({ brand, name: " " })).status, 400);
  assert.equal((await held({ name: "Big Red" })).status, 400);
});
