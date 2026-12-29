/**
 * Storage places (#1117) against a live local host and its Postgres: `/api/storage-places*`, the `place=`
 * filter, the place that a save, an import of an account or a merge leaves behind, and what a stranger sees.
 *
 * Two brand-new users per run: `ada` has places, `bea` tries everything on them with their real ids. Nobody else's
 * rows are touched. A scan matches by a catalog barcode, so no model is asked. Inventory mode's own add with a
 * place is in `capture-auto-add.e2e.test.cjs`, which switches that feature on.
 *
 * Needs a host with AUTH_DEV_BYPASS=true and its database named in PGDATABASE or DATABASE_URL. Skips without
 * them, unless E2E_REQUIRE_HOST=true (CI). Run: node --test tests/storage-places.e2e.test.cjs
 */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");
const { pgConfig, createTestShade, deleteTestShades, linkCatalogBarcode } = require("./helpers/catalog-barcode.cjs");

const BASE = (process.env.E2E_API_BASE || "http://localhost:7071/api").replace(/\/+$/, "");
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const BRAND = "__TEST__PLACES__";
const ADMIN = 2;

let db;
let connected = false;
let unavailable = null;
const users = {};
const shades = [];
let gtins = 0;

async function api(path, { user = "ada", method = "GET", body } = {}) {
  const id = typeof user === "number" ? user : users[user];
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(user === null ? {} : { Authorization: `Bearer dev:${id}` }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // The CSV export, and the host's own 404.
  }
  return { status: response.status, json, text };
}

async function newUser(name) {
  const { rows } = await db.query(`INSERT INTO app_user (external_id, email) VALUES ($1, $1 || '@example.test') RETURNING user_id AS id`, [
    `places-${name}-${RUN_ID}`,
  ]);
  users[name] = Number(rows[0].id);
  return users[name];
}

before(async () => {
  try {
    db = new Client(pgConfig());
    await db.connect();
    connected = true;
    await newUser("ada");
    await newUser("bea");
    const listed = await api("/storage-places");
    assert.equal(listed.status, 200, `GET /storage-places answered ${listed.status}`);
  } catch (error) {
    unavailable = error.message;
  }
});

after(async () => {
  if (!connected) return;
  try {
    await db.query(`DELETE FROM app_user WHERE user_id = ANY($1::bigint[])`, [Object.values(users)]);
    // The shades of the merge test point at one another. Not swallowed: shades left behind would be in the first
    // page of the catalog for every suite after this one.
    await db.query(`UPDATE shade SET merged_into_shade_id = NULL WHERE shade_id = ANY($1::bigint[])`, [shades]);
    await db.query(`DELETE FROM shade_alias WHERE shade_id = ANY($1::bigint[])`, [shades]);
    await deleteTestShades(db, shades);
  } finally {
    await db.end();
  }
});

function hostTest(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (process.env.E2E_REQUIRE_HOST === "true") assert.fail(unavailable);
      t.skip(unavailable);
      return;
    }
    await run(t);
  });
}

async function newShade(name) {
  const id = String(await createTestShade(db, { brand: BRAND, name: `${name} ${RUN_ID}` }));
  shades.push(Number(id));
  return id;
}
/** Polishes on a user's list, put there by the API. */
async function hold(count, { user = "ada", status = "owned", ...body } = {}) {
  const ids = [];
  for (let i = 0; i < count; i += 1) {
    const id = await newShade(`P${shades.length}`);
    const saved = await api("/polishes", { user, method: "POST", body: { shadeId: id, status, ...body } });
    assert.equal(saved.status, 201, saved.text);
    ids.push(id);
  }
  return ids;
}
const create = async (name, user = "ada", extra = {}) => {
  const answer = await api("/storage-places", { user, method: "POST", body: { name, ...extra } });
  assert.equal(answer.status, 201, answer.text);
  return answer.json.place;
};
const places = async (user = "ada") => (await api("/storage-places", { user })).json;
const assign = (shadeIds, storagePlaceId, user = "ada") =>
  api("/storage-places/assign", { user, method: "PUT", body: { shadeIds, storagePlaceId } });
const read = async (id, user = "ada") => (await api(`/polishes/${id}`, { user })).json;
const put = (id, body, user = "ada") => api(`/polishes/${id}`, { user, method: "PUT", body });
const listed = async (query, user = "ada") =>
  (await api(`/polishes?pageSize=250&${query}`, { user })).json.polishes.map((polish) => polish.id).sort();
/** The place in the row itself, whatever the status hides. */
const rowPlace = async (shadeId, user = "ada") =>
  (
    await db.query(`SELECT storage_place_id::text AS place FROM user_inventory_item WHERE user_id = $1 AND shade_id = $2`, [
      users[user],
      shadeId,
    ])
  ).rows[0]?.place;
/** Starts from nothing: the tests count. */
async function clear(user = "ada") {
  await db.query(`DELETE FROM user_inventory_item WHERE user_id = $1`, [users[user]]);
  await db.query(`DELETE FROM storage_place WHERE user_id = $1`, [users[user]]);
  // Through the API, so that its cache hears of it.
  const { status } = await api("/storage-places", { user, method: "POST", body: { name: "Clear" } });
  assert.equal(status, 201);
  const [{ id }] = (await places(user)).places;
  assert.equal((await api(`/storage-places/${id}`, { user, method: "DELETE" })).status, 200);
}

hostTest("nobody gets in without signing in", async () => {
  for (const [path, method, body] of [
    ["/storage-places", "GET"],
    ["/storage-places", "POST", { name: "Bin" }],
    ["/storage-places/1", "PATCH", { name: "Bin" }],
    ["/storage-places/1", "DELETE"],
    ["/storage-places/order", "PUT", { ids: [] }],
    ["/storage-places/assign", "PUT", { shadeIds: ["1"], storagePlaceId: null }],
  ]) {
    assert.equal((await api(path, { user: null, method, body })).status, 401, `${method} ${path}`);
  }
});

hostTest("the ids of a whole list: what its pages have, in their order, and nobody else's", async () => {
  await clear();
  await clear("bea");
  const bin = await create("Bin 1");
  const beas = await create("Bea's bin", "bea");
  const held = await hold(7);
  const [destash] = await hold(1, { status: "destash" });
  const [wished] = await hold(1, { status: "wishlist" });
  await assign([...held.slice(0, 4), destash, wished], bin.id);
  // Bea has two of the same shades, in a place of her own.
  for (const id of held.slice(0, 2)) {
    assert.equal((await api("/polishes", { user: "bea", method: "POST", body: { shadeId: id, storagePlaceId: beas.id } })).status, 201);
  }
  const idsOf = async (query, user = "ada") => {
    const answer = await api(`/polishes/ids?${query}`, { user });
    assert.equal(answer.status, 200, answer.text);
    return answer.json;
  };
  /** Every page of the list, three at a time. */
  const paged = async (query, user = "ada") => {
    const ids = [];
    for (let page = 1; ; page += 1) {
      const answer = await api(`/polishes?${query}&page=${page}&pageSize=3`, { user });
      assert.equal(answer.status, 200, answer.text);
      const { polishes, total } = answer.json;
      ids.push(...polishes.map((polish) => polish.id));
      if (ids.length >= total) return { ids, total };
      assert.ok(polishes.length > 0, `page ${page} of ${query} is empty after ${ids.length} of ${total}`);
    }
  };
  for (const [query, count] of [
    ["status=owned", 7],
    [`place=${bin.id}`, 5],
    [`place=${bin.id}&status=owned&sortBy=name&sortOrder=desc`, 4],
    ["place=none&status=owned", 3],
    ["status=owned,wishlist&sortBy=status&sortOrder=asc", 8],
    [`status=owned&search=${encodeURIComponent(RUN_ID)}&sortBy=brand&sortOrder=asc`, 7],
    ["status=archived", 0],
  ]) {
    const answer = await idsOf(query);
    assert.equal(answer.total, count, query);
    assert.deepEqual(answer, await paged(query), query);
  }
  assert.deepEqual(await idsOf("status=owned&limit=2&sortBy=name"), {
    ids: (await paged("status=owned&sortBy=name")).ids.slice(0, 2),
    total: 7,
  });

  // The same shades, asked for by Bea: her rows decide, and Ada's place finds nothing.
  assert.deepEqual((await idsOf("status=owned", "bea")).ids.sort(), held.slice(0, 2).sort());
  assert.deepEqual(await idsOf(`place=${bin.id}`, "bea"), { ids: [], total: 0 });
  assert.deepEqual(await idsOf(`place=${beas.id}`), { ids: [], total: 0 });

  // Read every time: a move shows at once.
  await assign([held[6]], bin.id);
  assert.equal((await idsOf(`place=${bin.id}`)).total, 6);
  assert.equal((await api("/polishes/ids?place=bin")).status, 400);
  assert.equal((await api("/polishes/ids", { user: null })).status, 401);
});

hostTest("the ids of the whole catalog leave out another user's private polish", async () => {
  const name = `Private ${RUN_ID}`;
  const secret = String(await createTestShade(db, { brand: BRAND, name, status: "user_submitted", createdByUserId: users.bea }));
  shades.push(Number(secret));
  // Newest first, so that it would be among them however long the catalog is.
  for (const query of ["", "sortBy=createdAt&sortOrder=desc", "scope=catalog", "availability=not-owned", `search=${encodeURIComponent(name)}`]) {
    const answer = await api(`/polishes/ids?${query}`);
    assert.equal(answer.status, 200, answer.text);
    assert.ok(!answer.json.ids.includes(secret), `Ada gets Bea's polish with "${query}"`);
  }
  // It is there for Bea, so it is the user that leaves it out.
  const beas = await api(`/polishes/ids?search=${encodeURIComponent(name)}`, { user: "bea" });
  assert.ok(beas.json.ids.includes(secret), beas.text);
  assert.ok((await api("/polishes/ids", { user: "bea" })).json.ids.includes(secret));
});

hostTest("a place: make, rename, order, fill, count and filter", async () => {
  await clear();
  const bin1 = await create("  Bin   1 ");
  const bin2 = await create("Bin 2");
  const bag = await create("In my bag");
  assert.equal(bin1.name, "Bin 1");
  assert.deepEqual((await places()).places.map((place) => place.name), ["Bin 1", "Bin 2", "In my bag"]);

  const taken = await api("/storage-places", { method: "POST", body: { name: "bin 1" } });
  assert.deepEqual([taken.status, taken.json.code, taken.json.place], [409, "place_name_taken", { id: bin1.id, name: "Bin 1" }]);
  assert.equal((await api("/storage-places", { method: "POST", body: { name: "  " } })).status, 400);
  assert.equal((await api("/storage-places", { method: "POST", body: { name: "x".repeat(41) } })).status, 400);

  const held = await hold(4);
  const [destash] = await hold(1, { status: "destash" });
  const [wished] = await hold(1, { status: "wishlist" });
  assert.deepEqual((await places()).withoutPlace, 5);

  const moved = await assign([...held, destash, wished], bin1.id);
  assert.equal(moved.status, 200, moved.text);
  assert.deepEqual([moved.json.moved, moved.json.already, moved.json.skipped], [5, 0, 1]);
  assert.deepEqual((await read(held[0])).storagePlace, { id: bin1.id, name: "Bin 1" });
  assert.equal((await read(wished)).storagePlace, null);
  assert.deepEqual(await listed(`place=${bin1.id}`), [...held, destash].sort());
  assert.deepEqual(await listed(`place=${bin1.id}&status=owned`), [...held].sort());
  assert.deepEqual(await listed("place=none"), []);
  assert.equal((await api("/polishes?place=bin")).status, 400);

  // One more there, one in the bag; the cached lists above follow.
  const again = await assign(held.slice(0, 2), bag.id);
  assert.deepEqual([again.json.moved, again.json.already], [2, 0]);
  assert.deepEqual((await assign(held.slice(0, 2), bag.id)).json, { moved: 0, already: 2, skipped: 0, undo: [] });
  assert.deepEqual(await listed(`place=${bin1.id}`), [...held.slice(2), destash].sort());
  assert.deepEqual((await places()).places.map((place) => [place.name, place.count]), [["Bin 1", 3], ["Bin 2", 0], ["In my bag", 2]]);

  // A new name is on the list and on the polish at once.
  await listed(`place=${bag.id}`);
  const renamed = await api(`/storage-places/${bag.id}`, { method: "PATCH", body: { name: "Travel bag" } });
  assert.deepEqual([renamed.status, renamed.json.place.name, renamed.json.place.count], [200, "Travel bag", 2]);
  assert.equal((await read(held[0])).storagePlace.name, "Travel bag");
  const row = (await api(`/polishes?place=${bag.id}`)).json.polishes[0];
  assert.equal(row.storagePlace.name, "Travel bag");
  assert.equal((await api(`/storage-places/${bag.id}`, { method: "PATCH", body: { name: "BIN 2" } })).json.code, "place_name_taken");
  assert.equal((await api(`/storage-places/${bag.id}`, { method: "PATCH", body: { name: "travel BAG" } })).status, 200, "its own name");

  const ordered = await api("/storage-places/order", { method: "PUT", body: { ids: [bag.id, bin1.id] } });
  assert.deepEqual(ordered.json.places.map((place) => place.id), [bag.id, bin1.id, bin2.id]);
  assert.equal((await api("/storage-places/order", { method: "PUT", body: { ids: [bin2.id, "999999999"] } })).status, 404);
  assert.deepEqual((await places()).places.map((place) => place.id), [bag.id, bin1.id, bin2.id], "all or nothing");
});

hostTest("the Undo of a move puts back only what is still where the move left it", async () => {
  await clear();
  const [a, b] = [await create("A"), await create("B")];
  const [one, two, three] = await hold(3);
  await assign([one], a.id);
  const move = (await assign([one, two, three], b.id)).json;
  assert.equal(move.moved, 3);
  await assign([three], a.id);
  const undo = () =>
    api("/storage-places/assign", { method: "PUT", body: { moves: move.undo, onlyFrom: b.id } });
  const counts = ({ json }) => [json.moved, json.already, json.skipped];
  assert.deepEqual(counts(await undo()), [2, 0, 1]);
  assert.deepEqual(counts(await undo()), [0, 2, 1], "a repeat finds them back already");
  assert.deepEqual(
    [(await read(one)).storagePlace?.name, (await read(two)).storagePlace, (await read(three)).storagePlace.name],
    ["A", null, "A"]
  );
});

hostTest("deleting a place keeps the polishes, and its Undo brings back both", async () => {
  await clear();
  const [a, b, c] = [await create("A"), await create("B"), await create("C")];
  const [one, two, three, gone] = await hold(4);
  await assign([one, two, three, gone], b.id);
  assert.equal((await put(gone, { status: "archived" })).status, 200);

  const deleted = await api(`/storage-places/${b.id}`, { method: "DELETE" });
  assert.equal(deleted.status, 200, deleted.text);
  assert.deepEqual([deleted.json.deleted.name, deleted.json.deleted.count, deleted.json.deleted.undo.position], ["B", 3, 1]);
  assert.deepEqual(deleted.json.places.map((place) => place.id), [a.id, c.id]);
  assert.equal(deleted.json.withoutPlace, 3);
  assert.equal((await read(one)).storagePlace, null);
  assert.equal((await read(one)).status, "owned");
  assert.equal((await api(`/storage-places/${b.id}`, { method: "DELETE" })).status, 404);

  // Put away again before the Undo: that one stays.
  await assign([two], c.id);
  const back = await create("B", "ada", { undoDelete: deleted.json.deleted.undo });
  assert.equal(back.count, 2);
  assert.deepEqual((await places()).places.map((place) => place.name), ["A", "B", "C"]);
  assert.deepEqual([(await read(one)).storagePlace.id, (await read(two)).storagePlace.id], [back.id, c.id]);
  // The archived one, too: its own Undo still finds the place.
  assert.equal(await rowPlace(gone), back.id);
  assert.equal((await put(gone, { undoArchive: true })).json.storagePlace.id, back.id);
});

hostTest("another user's places cannot be read, used, renamed, deleted or ordered", async () => {
  await clear();
  await clear("bea");
  const hers = await create("Ada's secret drawer");
  const [adas] = await hold(1);
  await assign([adas], hers.id);
  const own = await create("Bea's box", "bea");
  // A name is one person's: hers may be called like Ada's, and nothing says that there is another.
  await create("Ada's secret drawer", "bea").then(({ id }) => api(`/storage-places/${id}`, { user: "bea", method: "DELETE" }));
  const [beas] = await hold(1, { user: "bea" });
  // Both have this one.
  assert.equal((await api("/polishes", { user: "bea", method: "POST", body: { shadeId: adas } })).status, 201);

  const as = (path, method, body) => api(path, { user: "bea", method, body });
  const refused = [
    await as(`/storage-places/${hers.id}`, "PATCH", { name: "Mine" }),
    // A name she uses herself must not tell whether the id exists.
    await as(`/storage-places/${hers.id}`, "PATCH", { name: "Bea's box" }),
    await as(`/storage-places/${hers.id}`, "DELETE"),
    await as("/storage-places/order", "PUT", { ids: [hers.id, own.id] }),
    await assign([beas], hers.id, "bea"),
    await as("/storage-places/assign", "PUT", { moves: [{ shadeId: beas, storagePlaceId: hers.id }], onlyFrom: null }),
    await put(beas, { storagePlaceId: hers.id }, "bea"),
    await as("/polishes", "POST", { shadeId: await newShade("Never added"), storagePlaceId: hers.id }),
  ];
  for (const [i, answer] of refused.entries()) {
    assert.deepEqual([answer.status, answer.json?.code], [404, "place_not_found"], `request ${i}: ${answer.text}`);
    assert.ok(!answer.text.includes("secret drawer"));
  }
  assert.equal(await rowPlace(beas, "bea"), null);

  // Her own list and filter say nothing about the other's place, and a move of a shared shade is hers alone.
  assert.deepEqual((await places("bea")).places.map((place) => place.name), ["Bea's box"]);
  assert.deepEqual(await listed(`place=${hers.id}`, "bea"), []);
  assert.equal((await read(adas, "bea")).storagePlace, null);
  assert.equal((await assign([adas], own.id, "bea")).json.moved, 1);
  assert.equal((await assign([adas], null, "bea")).json.moved, 1);
  // Not on her list: nothing is moved, and no row is made.
  const [onlyAdas] = await hold(1);
  assert.deepEqual((await assign([onlyAdas], own.id, "bea")).json, { moved: 0, already: 0, skipped: 1, undo: [] });

  assert.deepEqual((await places()).places.map((place) => [place.name, place.count]), [["Ada's secret drawer", 1]]);
  assert.equal((await read(adas)).storagePlace.id, hers.id);

  // A row that does point at another user's place (the foreign key allows it) shows nothing of it.
  await db.query(`UPDATE user_inventory_item SET storage_place_id = $1 WHERE user_id = $2 AND shade_id = $3`, [hers.id, users.bea, beas]);
  await assign([adas], own.id, "bea");
  assert.equal((await read(beas, "bea")).storagePlace, null);
  assert.ok(!(await api("/polishes/export?format=json", { user: "bea" })).text.includes("secret drawer"));
  assert.deepEqual((await places()).places.map((place) => place.count), [1], "nor does it count for its owner");
});

hostTest("at most 100 places, and 250 polishes at once", async () => {
  await clear("bea");
  await db.query(`INSERT INTO storage_place (user_id, name, position) SELECT $1, 'Bin ' || n, n FROM generate_series(1, 99) n`, [users.bea]);
  const both = await Promise.all(
    ["Bin 100", "Bin 101"].map((name) => api("/storage-places", { user: "bea", method: "POST", body: { name } }))
  );
  assert.deepEqual(both.map((answer) => answer.status).sort(), [201, 409], "two at once do not slip past the limit");
  assert.equal(both.find((answer) => answer.status === 409).json.code, "too_many_places");

  const [{ id }] = (await places("bea")).places;
  const ids = Array.from({ length: 251 }, (_, i) => String(900_000_000 + i));
  assert.equal((await assign(ids, id, "bea")).status, 400);
  assert.deepEqual((await assign(ids.slice(1), id, "bea")).json.skipped, 250);
  assert.equal((await assign([], id, "bea")).status, 400);
  assert.equal((await api("/storage-places/assign", { user: "bea", method: "PUT", body: { shadeIds: ids.slice(0, 1) } })).status, 400);
});

hostTest("a merged account above the limit can take a delete back, and nobody grows past the limit with it", async () => {
  const seed = async (count) => {
    await clear("bea");
    await db.query(`INSERT INTO storage_place (user_id, name, position) SELECT $1, 'Bin ' || n, n - 1 FROM generate_series(1, $2::int) n`, [
      users.bea,
      count,
    ]);
    return (await places("bea")).places;
  };
  const send = (body) => api("/storage-places", { user: "bea", method: "POST", body });
  const before = await seed(130);
  const [polish] = await hold(1, { user: "bea" });
  assert.equal((await assign([polish], before[7].id, "bea")).json.moved, 1);
  const { deleted } = (await api(`/storage-places/${before[7].id}`, { user: "bea", method: "DELETE" })).json;
  const back = await send({ name: deleted.name, undoDelete: deleted.undo });
  assert.equal(back.status, 201, back.text);
  assert.deepEqual(back.json.places.map((place) => place.name), before.map((place) => place.name), "where it was");
  assert.equal((await read(polish, "bea")).storagePlace.name, "Bin 8");
  assert.equal((await send({ name: "One more" })).json.code, "too_many_places", "a new place has no more room than before");

  // The most that two full accounts can bring.
  await seed(199);
  const undoDelete = { position: 0, shadeIds: [] };
  const both = await Promise.all([1, 2].map((n) => send({ name: `Made up ${n}`, undoDelete })));
  assert.deepEqual(both.map((answer) => answer.status).sort(), [201, 409]);
  assert.equal((await places("bea")).places.length, 200);
});

hostTest("a place deleted while a save is under way answers as a place that is gone", async () => {
  await clear();
  const other = new Client(pgConfig());
  await other.connect();
  /** The place's row is deleted, and the commit waits until the save has asked for it. */
  const during = async (place, run) => {
    await other.query("BEGIN");
    await other.query(`DELETE FROM storage_place WHERE storage_place_id = $1`, [place.id]);
    const answer = run();
    await new Promise((resolve) => setTimeout(resolve, 400));
    await other.query("COMMIT");
    return answer;
  };
  const gone = (answer) => assert.deepEqual([answer.status, answer.json?.code], [404, "place_not_found"], answer.text);
  try {
    const [held] = await hold(1);
    const two = await create("Two");
    gone(await during(two, () => put(held, { storagePlaceId: two.id })));
    const three = await create("Three");
    const added = await newShade("Raced");
    gone(await during(three, () => api("/polishes", { method: "POST", body: { shadeId: added, storagePlaceId: three.id } })));
    assert.equal((await read(added)).status, null, "nothing is saved, so the app can save it again without a place");
    const four = await create("Four");
    const polish = await scanned("Raced scan");
    const captureId = await scan(polish);
    gone(await during(four, () => api(`/capture/${captureId}/finalize`, { method: "POST", body: { storagePlaceId: four.id } })));
    const second = await api(`/capture/${captureId}/finalize`, { method: "POST", body: {} });
    assert.equal(second.json.status, "matched", second.text);
    assert.deepEqual([(await read(polish.shadeId)).quantity, await rowPlace(polish.shadeId)], [1, null]);
  } finally {
    await other.end();
  }
});

hostTest("where a polish lives through its statuses", async () => {
  await clear();
  const [bin, box] = [await create("Bin"), await create("Box")];
  const [id] = await hold(1, { storagePlaceId: bin.id });
  assert.equal((await read(id)).storagePlace.id, bin.id, "made with its place");

  // Destash: still in the bin. A note does not move it.
  assert.equal((await put(id, { status: "destash" })).json.storagePlace.id, bin.id);
  assert.equal((await put(id, { notes: "sticky cap" })).json.storagePlace.id, bin.id);
  assert.equal((await put(id, { storagePlaceId: box.id })).json.storagePlace.id, box.id);
  assert.equal((await put(id, { storagePlaceId: null })).json.storagePlace, null);
  assert.equal((await put(id, { status: "owned", storagePlaceId: bin.id })).json.storagePlace.id, bin.id);

  // Added again by hand, for a run at another bin: the ones there are stay where they are.
  const again = await api("/polishes", { method: "POST", body: { shadeId: id, addBottle: true, storagePlaceId: box.id } });
  assert.deepEqual([again.json.quantity, again.json.storagePlace.id], [2, bin.id]);
  await put(id, { status: "destash" });
  assert.equal((await api("/polishes", { method: "POST", body: { shadeId: id, status: "destash", storagePlaceId: box.id } })).json.storagePlace.id, bin.id);
  await put(id, { status: "owned" });

  // Archived: kept, not shown, not counted, not found. Undo brings it back.
  assert.equal((await put(id, { status: "archived" })).json.storagePlace, null);
  assert.equal(await rowPlace(id), bin.id);
  assert.equal((await places()).places[0].count, 0);
  assert.deepEqual(await listed(`place=${bin.id}`), []);
  assert.deepEqual((await assign([id], box.id)).json.skipped, 1);
  assert.equal((await put(id, { undoArchive: true })).json.storagePlace.id, bin.id);

  // On the wishlist and off again: back where it was, place and all.
  assert.equal((await put(id, { status: "wishlist" })).json.storagePlace, null);
  assert.equal((await api(`/polishes/${id}`, { method: "DELETE", body: { offWishlist: true } })).json.polish.storagePlace.id, bin.id);

  // "I own it" on the wishlist, taken back, and the heart off: the same bin still, whatever the polish was in between.
  for (const put2nd of [{}, { storagePlaceId: box.id }]) {
    await put(id, { status: "wishlist" });
    await put(id, { status: "owned", ...put2nd });
    await put(id, { status: "wishlist", undoAdd: true });
    const back = await api(`/polishes/${id}`, { method: "DELETE", body: { offWishlist: true } });
    assert.equal(back.json.polish.storagePlace?.id, bin.id, back.text);
  }
  // The bin deleted meanwhile: no place. Deleted and brought back, which is another id: that one.
  await put(id, { status: "wishlist" });
  const { deleted } = (await api(`/storage-places/${bin.id}`, { method: "DELETE" })).json;
  const again2 = (await api("/storage-places", { method: "POST", body: { name: "Bin", undoDelete: deleted.undo } })).json.place;
  assert.equal((await api(`/polishes/${id}`, { method: "DELETE", body: { offWishlist: true } })).json.polish.storagePlace.id, again2.id);
  bin.id = again2.id;
  const [other] = await hold(1, { storagePlaceId: (await create("Short-lived")).id });
  await put(other, { status: "wishlist" });
  await api(`/storage-places/${(await places()).places.find((place) => place.name === "Short-lived").id}`, { method: "DELETE" });
  assert.equal((await api(`/polishes/${other}`, { method: "DELETE", body: { offWishlist: true } })).json.polish.storagePlace, null);

  // Bought again: a new bottle, which nobody has put anywhere.
  await put(id, { status: "archived" });
  assert.equal((await put(id, { status: "owned" })).json.storagePlace, null);
  assert.equal(await rowPlace(id), null);
  // A wishlist polish has no place, also when a request names one.
  assert.equal((await put(id, { status: "wishlist", storagePlaceId: bin.id })).json.storagePlace, null);
  assert.equal(await rowPlace(id), null);
  assert.equal((await put(id, { status: "owned", storagePlaceId: bin.id })).json.storagePlace.id, bin.id);
});

hostTest("a move is a change: a write that was made from before it is refused", async () => {
  await clear();
  const bin = await create("Bin");
  const [id] = await hold(1);
  const before = await read(id);
  await assign([id], bin.id);
  const stale = await put(id, { notes: "x", expected: { status: "owned", updatedAt: before.updatedAt } });
  assert.deepEqual([stale.status, stale.json.code, stale.json.polish.storagePlace.id], [409, "polish_changed", bin.id]);
  assert.equal((await put(id, { storagePlaceId: null, expected: { status: "wishlist" } })).status, 409);
  assert.equal((await read(id)).storagePlace.id, bin.id);
});

/** An EAN-13 of this run's own for a new catalog shade, and a scan of it. */
async function scanned(name) {
  const shadeId = await newShade(name);
  gtins += 1;
  const digits = `27${String(Date.now()).slice(-7)}${String(gtins).padStart(3, "0")}`;
  const sum = [...digits].reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  const gtin = `${digits}${(10 - (sum % 10)) % 10}`;
  await linkCatalogBarcode(db, Number(shadeId), gtin);
  return { shadeId, gtin };
}
async function scan({ shadeId, gtin }, user = "ada") {
  const started = await api("/capture/start", { user, method: "POST", body: { metadata: { source: "e2e", gtin, barcodeFormat: "ean_13" } } });
  const { captureId } = started.json;
  const checked = await api(`/capture/${captureId}/check`, { user, method: "POST" });
  assert.equal(checked.json?.match?.shadeId, shadeId, checked.text);
  return captureId;
}

hostTest("Rapid Add puts new bottles in the place, never moves one there is, and its undo stays exact", async () => {
  await clear();
  await clear("bea");
  const [bin, box] = [await create("Bin"), await create("Box")];
  const finalize = (captureId, body) => api(`/capture/${captureId}/finalize`, { method: "POST", body });
  const undo = (captureId) => api(`/capture/${captureId}/undo`, { method: "POST" });

  // Finalize, a new polish: in the bin, and the undo deletes the row.
  const first = await scanned("Finalized");
  let captureId = await scan(first);
  assert.equal((await finalize(captureId, { storagePlaceId: bin.id })).json.status, "matched");
  assert.equal((await read(first.shadeId)).storagePlace.id, bin.id);
  assert.equal((await undo(captureId)).json.restored, null);
  assert.equal((await read(first.shadeId)).status, null);

  // The named save the web sends for a match.
  captureId = await scan(first);
  const saveId = randomUUID();
  const save = () => put(first.shadeId, { status: "owned", captureId, saveId, storagePlaceId: bin.id });
  assert.equal((await save()).json.storagePlace.id, bin.id);
  assert.equal((await save()).json.quantity, 1, "a repeat adds nothing");
  assert.equal((await undo(captureId)).status, 200);
  assert.equal(await rowPlace(first.shadeId), undefined);

  // Another bottle of one that lives in the box: counted, not moved, by either way.
  const [owned] = await hold(1, { storagePlaceId: box.id });
  const bottle = { shadeId: owned, gtin: null };
  const plain = (await api("/capture/start", { method: "POST", body: { metadata: { source: "e2e" } } })).json.captureId;
  const more = await put(bottle.shadeId, { status: "owned", captureId: plain, saveId: randomUUID(), addBottle: true, storagePlaceId: bin.id });
  assert.deepEqual([more.json.quantity, more.json.storagePlace.id], [2, box.id]);

  // Out of the archive into the bin; the undo puts it back in the archive with the place it had there.
  const back = await scanned("Bought again");
  assert.equal((await api("/polishes", { method: "POST", body: { shadeId: back.shadeId, storagePlaceId: box.id } })).status, 201);
  await put(back.shadeId, { status: "archived" });
  captureId = await scan(back);
  assert.equal((await finalize(captureId, { storagePlaceId: bin.id })).json.status, "matched");
  assert.equal((await read(back.shadeId)).storagePlace.id, bin.id);
  assert.deepEqual((await undo(captureId)).json.restored, { status: "archived", quantity: 1 });
  assert.equal(await rowPlace(back.shadeId), box.id);

  // Moved by hand since: no longer as the scan left it, so the undo leaves it alone.
  const moved = await scanned("Moved since");
  captureId = await scan(moved);
  await finalize(captureId, { storagePlaceId: bin.id });
  await assign([moved.shadeId], box.id);
  assert.deepEqual([(await undo(captureId)).status, (await read(moved.shadeId)).storagePlace.id], [409, box.id]);

  // A place that is gone, or never was: said before anything is saved.
  const late = await scanned("Late");
  captureId = await scan(late);
  const beas = await create("Bea's bin", "bea");
  for (const storagePlaceId of [beas.id, "999999999", "Bin", { toString: 1 }]) {
    const refused = await finalize(captureId, { storagePlaceId });
    assert.deepEqual([refused.status, refused.json.code], [404, "place_not_found"], refused.text);
  }
  assert.equal((await read(late.shadeId)).status, null);
  // Clients from before places send no body.
  assert.equal((await finalize(captureId)).json.status, "matched");
  assert.equal((await read(late.shadeId)).storagePlace, null);
});

hostTest("the answer to \"which one is it?\" puts the bottle in the place, and only in the caller's own", async () => {
  await clear();
  await clear("bea");
  const [bin, beas] = [await create("Bin"), await create("Bin", "bea")];
  // One name, two brands, no brand read: a pick list.
  const name = `Twin Heliotrope Basalt ${RUN_ID}`;
  const twins = [];
  for (const brand of [BRAND, `${BRAND}2`]) {
    twins.push(String(await createTestShade(db, { brand, name })));
    shades.push(Number(twins.at(-1)));
  }
  const started = await api("/capture/start", { method: "POST", body: { metadata: { source: "e2e", shadeName: name } } });
  const { captureId } = started.json;
  const asked = await api(`/capture/${captureId}/finalize`, { method: "POST", body: { storagePlaceId: bin.id } });
  assert.equal(asked.json.status, "needs_question", asked.text);
  const answer = (storagePlaceId) =>
    api(`/capture/${captureId}/answer`, {
      method: "POST",
      body: { questionId: asked.json.question.id, answer: twins[0], storagePlaceId },
    });
  assert.equal((await answer(beas.id)).json.code, "place_not_found");
  assert.equal((await read(twins[0])).status, null, "nothing is saved for a place that is not hers");
  const saved = await answer(bin.id);
  assert.equal(saved.json.status, "matched", saved.text);
  assert.equal((await read(twins[0])).storagePlace.id, bin.id);
});

hostTest("an undo does not bring back a place that is gone, or one that is not the user's", async () => {
  await clear();
  await clear("bea");
  const [bin, box] = [await create("Bin"), await create("Box")];
  const beas = await create("Bea's box", "bea");
  const undone = async (before, tamper) => {
    const polish = await scanned("Undone");
    await api("/polishes", { method: "POST", body: { shadeId: polish.shadeId, storagePlaceId: before.id } });
    await put(polish.shadeId, { status: "archived" });
    const captureId = await scan(polish);
    assert.equal((await api(`/capture/${captureId}/finalize`, { method: "POST", body: { storagePlaceId: bin.id } })).json.status, "matched");
    await tamper(captureId);
    assert.equal((await api(`/capture/${captureId}/undo`, { method: "POST" })).json.restored?.status, "archived");
    return rowPlace(polish.shadeId);
  };
  assert.equal(await undone(box, () => api(`/storage-places/${box.id}`, { method: "DELETE" })), null);
  // No request can write this record; the restore looks the place up all the same.
  const planted = (captureId) =>
    db.query(
      `UPDATE capture_session SET metadata = jsonb_set(metadata, '{saveUndo,before,storagePlaceId}', to_jsonb($2::text)) WHERE capture_uuid = $1::uuid`,
      [captureId, beas.id]
    );
  assert.equal(await undone(bin, planted), null);
});

hostTest("requests at the same moment: one place per name, and no polish in a place that is gone", async () => {
  await clear();
  const same = await Promise.all(Array.from({ length: 4 }, () => api("/storage-places", { method: "POST", body: { name: "Shelf" } })));
  assert.deepEqual(same.map((answer) => answer.status).sort(), [201, 409, 409, 409]);
  const held = await hold(6);
  // The database may call one of them a deadlock, about a second later; the API then runs it again.
  for (let round = 0; round < 3; round += 1) {
    const { id } = await create(`Round ${round}`);
    const answers = await Promise.all([
      assign(held, id),
      api(`/storage-places/${id}`, { method: "DELETE" }),
      put(held[0], { storagePlaceId: id }),
    ]);
    assert.ok(answers.every((answer) => answer.status === 200 || answer.json.code === "place_not_found"), JSON.stringify(answers.map((a) => a.text)));
    assert.deepEqual([await rowPlace(held[0]), await rowPlace(held[5])], [null, null]);
  }
});

hostTest("two accounts merged: places of one name join, the rest move over", async () => {
  await newUser("kept");
  await newUser("twin");
  const kept = { bin: await create("Bin 1", "kept"), shelf: await create("Shelf", "kept") };
  const twin = { bin: await create("BIN 1", "twin"), bag: await create("Bag", "twin") };
  const both = await hold(3, { user: "kept" });
  const [onlyTwin, inBag] = await hold(2, { user: "twin" });
  for (const shadeId of both) await api("/polishes", { user: "twin", method: "POST", body: { shadeId } });
  await assign([both[0]], kept.shelf.id, "kept");
  await assign([both[0], both[1], onlyTwin], twin.bin.id, "twin");
  await assign([inBag], twin.bag.id, "twin");
  // Archived on the kept account in an old bin, owned and nowhere on the other: nowhere.
  await assign([both[2]], kept.bin.id, "kept");
  await put(both[2], { status: "archived" }, "kept");
  // A second bottle, scanned before the merge. The merge changes the row, so its Undo, which knows only the old
  // account's bin, is refused.
  const scannedTwice = await scanned("Twice");
  await api("/polishes", { user: "twin", method: "POST", body: { shadeId: scannedTwice.shadeId, storagePlaceId: twin.bin.id } });
  const captureId = await scan(scannedTwice, "twin");
  assert.equal((await api(`/capture/${captureId}/finalize`, { user: "twin", method: "POST", body: {} })).json.status, "matched");

  const merged = await api("/users-admin/merge", {
    user: ADMIN,
    method: "POST",
    body: { sourceUserId: users.twin, targetUserId: users.kept },
  });
  assert.equal(merged.status, 200, merged.text);
  assert.deepEqual((await places("kept")).places.map((place) => [place.name, place.count]), [["Bin 1", 3], ["Shelf", 1], ["Bag", 1]]);
  const undone = await api(`/capture/${captureId}/undo`, { user: "kept", method: "POST" });
  assert.deepEqual([undone.status, undone.json.code], [409, "changed_since"], undone.text);
  assert.equal((await read(scannedTwice.shadeId, "kept")).storagePlace?.id, kept.bin.id, "the bin its own was joined to");
  assert.equal((await read(both[0], "kept")).storagePlace.id, kept.shelf.id, "the kept account's place wins");
  assert.equal((await read(both[1], "kept")).storagePlace.id, kept.bin.id, "else the other's");
  assert.equal((await read(onlyTwin, "kept")).storagePlace.id, kept.bin.id);
  assert.equal((await read(inBag, "kept")).storagePlace.id, twin.bag.id);
  assert.deepEqual([(await read(both[2], "kept")).status, (await read(both[2], "kept")).storagePlace], ["owned", null]);
  const strays = await db.query(
    `SELECT COUNT(*)::int AS count FROM user_inventory_item ui
     JOIN storage_place sp ON sp.storage_place_id = ui.storage_place_id AND sp.user_id <> ui.user_id
     WHERE ui.user_id = $1`,
    [users.kept]
  );
  assert.equal(strays.rows[0].count, 0);
});

hostTest("two shades merged: the kept row's place, else the other's", async () => {
  await clear();
  const { mergeShadeInto } = require("../dist/lib/shade-review");
  const [bin, box] = [await create("Bin"), await create("Box")];
  const merge = async (sourcePlace, targetPlace, { archivedSource = false } = {}) => {
    const [source, target] = await hold(2);
    if (sourcePlace) await assign([source], sourcePlace);
    if (targetPlace) await assign([target], targetPlace);
    if (archivedSource) await put(source, { status: "archived" });
    await db.query("BEGIN");
    try {
      await mergeShadeInto(db, {
        sourceShadeId: Number(source),
        targetShadeId: Number(target),
        adminUserId: ADMIN,
        sourceKind: "catalog",
      });
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
    return rowPlace(target);
  };
  assert.equal(await merge(bin.id, box.id), box.id);
  assert.equal(await merge(bin.id, null), bin.id);
  assert.equal(await merge(null, box.id), box.id);
  assert.equal(await merge(bin.id, null, { archivedSource: true }), null, "a place that was only kept is not where it is");
});

hostTest("the account goes, and its places with it", async () => {
  await newUser("leaver");
  const bin = await create("Bin", "leaver");
  await hold(1, { user: "leaver", storagePlaceId: bin.id });
  const answer = await api("/account", { user: "leaver", method: "DELETE", body: { confirm: "DELETE" } });
  assert.equal(answer.status, 200, answer.text);
  assert.equal((await db.query(`SELECT 1 FROM storage_place WHERE storage_place_id = $1`, [bin.id])).rows.length, 0);
});

hostTest("a place's name is in the owner's export, and on no shared page", async () => {
  await clear();
  const name = "Mum's bathroom";
  const place = await create(name);
  const [owned, wished, archived] = await hold(3);
  await assign([owned, wished, archived], place.id);
  await put(wished, { status: "wishlist" });
  await put(archived, { status: "archived" });

  const csv = (await api("/polishes/export?format=csv")).text.replace(/^\uFEFF/, "").trim().split("\r\n");
  assert.ok(csv[0].endsWith(",Place"));
  assert.deepEqual(csv.slice(1).filter((line) => line.endsWith(`,${name}`)).length, 1, "only for a polish she has");
  const { items } = (await api("/polishes/export?format=json")).json;
  assert.deepEqual(items.filter((item) => item.place === name).map((item) => item.shadeId), [owned]);

  const wishlist = await api("/wishlist-share", { method: "POST", body: {} });
  if (wishlist.status !== 200 && wishlist.status !== 201) {
    assert.equal(wishlist.json?.code, "feature_disabled", wishlist.text);
    return;
  }
  const open = (thing, token) => api(`/shared-${thing}`, { user: null, method: "POST", body: { token } });
  const sharedList = await open("wishlist", wishlist.json.token);
  assert.equal(sharedList.json.totalCount, 1);
  assert.ok(!/Mum|storagePlace/i.test(sharedList.text), sharedList.text);

  const key = `office-neutral:${owned}`;
  const saved = await api("/looks", {
    method: "POST",
    body: {
      id: key,
      templateId: "office-neutral",
      name: "Look",
      vibe: { occasion: "work", mood: "soft", finish: null, ownedOnly: true },
      steps: [{ role: "base", label: "Base", hex: "#AA3355", source: "owned", shadeId: owned, brand: BRAND, name: "P", storagePlace: place }],
    },
  });
  assert.ok(saved.status < 300, saved.text);
  const look = await api("/look-share", { method: "POST", body: { lookKey: key } });
  assert.ok(look.status < 300, look.text);
  const sharedLook = await open("look", look.json.token);
  assert.equal(sharedLook.status, 200, sharedLook.text);
  assert.ok(!/Mum|storagePlace/i.test(sharedLook.text), sharedLook.text);
});
