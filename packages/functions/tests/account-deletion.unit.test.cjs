/**
 * Self-serve account deletion (#539): `DELETE /api/account` (functions/account) and its two
 * phases in lib/account-deletion.
 *
 * Runs without a database or storage account: the DB is an in-memory fake keyed on the exported
 * SQL constants (so a statement this file does not know fails the test), blob deletes and the
 * folder listing are recorded. The real SQL runs against Postgres in tests/account-deletion.e2e.test.cjs.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const ACCOUNT = "https://swatchwatchacct.blob.core.windows.net";
const mediaUrl = (blobName) => `${ACCOUNT}/nail-photos/${blobName}`;

const USER = 1; // the account being deleted
const OTHER = 2; // must be untouched
const ADMIN = 3;
const EVAL_OWNER = 4; // a regular user that still owns admin bottle-eval samples

const lib = require("../dist/lib/account-deletion");

// ---------------------------------------------------------------------------
// Fake DB
// ---------------------------------------------------------------------------
const USER_TABLES = lib.USER_OWNED_DELETES.map((step) => step.table);
let db;
let failAccountDelete = false;
let failMediaRowDelete = false;
let failLiveOwnerCheck = false;

function resetDb() {
  failAccountDelete = false;
  failMediaRowDelete = false;
  failLiveOwnerCheck = false;
  db = {
    statements: [],
    transactions: 0,
    users: new Map([
      [USER, { role: "user" }],
      [OTHER, { role: "user" }],
      [ADMIN, { role: "admin" }],
      [EVAL_OWNER, { role: "user" }],
    ]),
    evalSampleOwners: [EVAL_OWNER],
    // table -> [{ userId }]: two rows each for the deleted user, one for the other user.
    rows: Object.fromEntries(USER_TABLES.map((table) => [table, [{ userId: USER }, { userId: USER }, { userId: OTHER }]])),
    assets: new Map([
      [101, { ownerId: USER, storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null }],
      [102, { ownerId: USER, storageUrl: mediaUrl("1/capture/c1/b.jpg"), thumbUrl: mediaUrl("1/capture/c1/b.thumb.jpg") }],
      [103, { ownerId: USER, storageUrl: "inline://capture/c2/abc.jpg", thumbUrl: null }],
      [201, { ownerId: OTHER, storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null }],
      [202, { ownerId: OTHER, storageUrl: "inline://capture/c9/zzz.jpg", thumbUrl: null }],
    ]),
    shades: new Map([
      [501, { createdBy: USER, status: "user_submitted", usedElsewhere: false }], // private: deleted
      [502, { createdBy: USER, status: "user_submitted", usedElsewhere: true }], // another user holds it: kept
      [503, { createdBy: USER, status: "active", usedElsewhere: false }], // approved = catalog: kept
      [504, { createdBy: OTHER, status: "user_submitted", usedElsewhere: false }], // someone else's: kept
      [505, { createdBy: null, status: "active", usedElsewhere: false }], // catalog: kept
    ]),
    shadeAliases: [{ shadeId: 501 }, { shadeId: 505 }],
  };
}
resetDb();

const deleteByTable = new Map(lib.USER_OWNED_DELETES.map((step) => [step.sql, step.table]));

async function fakeQuery(sql, params = []) {
  const text = String(sql);
  db.statements.push({ sql: text, params });

  // Dev-bypass auth lookup (lib/auth handleDevBypass).
  if (/FROM\s+app_user/i.test(text) && /WHERE\s+user_id\s*=\s*\$1/i.test(text) && !/FOR UPDATE/i.test(text) && /^\s*SELECT/i.test(text)) {
    const user = db.users.get(Number(params[0]));
    return { rows: user ? [{ user_id: Number(params[0]), external_id: `ext-${params[0]}`, email: null, role: user.role }] : [] };
  }

  if (text === lib.LOCK_ACCOUNT_SQL) {
    const user = db.users.get(Number(params[0]));
    return { rows: user ? [{ role: user.role }] : [] };
  }
  if (text === lib.OWNS_BOTTLE_EVAL_SQL) {
    return { rows: [{ ownsEvalSamples: db.evalSampleOwners.includes(Number(params[0])) }] };
  }
  if (text === lib.SELECT_USER_MEDIA_SQL) {
    // The user's own rows, plus rows of an account that no longer exists which only the user's
    // rows point at (`referencedBy`: what an admin merge leaves behind).
    const caller = Number(params[0]);
    const rows = [...db.assets]
      .filter(([, asset]) => asset.ownerId === caller || (!db.users.has(asset.ownerId) && asset.referencedBy === caller))
      .map(([imageId, asset]) => ({
        imageId: String(imageId),
        storageUrl: asset.storageUrl,
        thumbUrl: asset.thumbUrl,
        ownerId: String(asset.ownerId),
      }));
    return { rows };
  }
  if (text === lib.SELECT_LIVE_OWNERS_SQL) {
    if (failLiveOwnerCheck) throw new Error("simulated owner check failure");
    return { rows: params[0].map(Number).filter((id) => db.users.has(id)).map((id) => ({ userId: String(id) })) };
  }
  if (text === lib.SELECT_PRIVATE_SHADES_SQL) {
    const rows = [...db.shades]
      .filter(([, s]) => s.createdBy === Number(params[0]) && s.status === "user_submitted" && !s.usedElsewhere)
      .map(([shadeId]) => ({ shadeId: String(shadeId) }));
    return { rows };
  }
  if (deleteByTable.has(text)) {
    const table = deleteByTable.get(text);
    const before = db.rows[table].length;
    db.rows[table] = db.rows[table].filter((row) => row.userId !== Number(params[0]));
    return { rows: [], rowCount: before - db.rows[table].length };
  }
  if (text === lib.DELETE_PRIVATE_SHADE_ALIASES_SQL) {
    const ids = new Set(params[0].map(Number));
    db.shadeAliases = db.shadeAliases.filter((alias) => !ids.has(alias.shadeId));
    return { rows: [] };
  }
  if (text === lib.DELETE_PRIVATE_SHADES_SQL) {
    let rowCount = 0;
    for (const id of params[0].map(Number)) {
      const shade = db.shades.get(id);
      if (shade && shade.createdBy === Number(params[1]) && shade.status === "user_submitted") {
        db.shades.delete(id);
        rowCount += 1;
      }
    }
    return { rows: [], rowCount };
  }
  if (text === lib.DELETE_BLOBLESS_MEDIA_SQL) {
    const owners = params[1].map(Number);
    for (const imageId of params[0].map(Number)) {
      const asset = db.assets.get(imageId);
      if (asset && owners.includes(asset.ownerId) && asset.storageUrl.startsWith("inline://")) db.assets.delete(imageId);
    }
    return { rows: [] };
  }
  if (text === lib.DELETE_ACCOUNT_SQL) {
    if (failAccountDelete) throw new Error("simulated app_user delete failure");
    db.users.delete(Number(params[0]));
    // ON DELETE SET NULL on shade.created_by_user_id.
    for (const shade of db.shades.values()) if (shade.createdBy === Number(params[0])) shade.createdBy = null;
    return { rows: [], rowCount: 1 };
  }
  if (text === lib.DELETE_MEDIA_ROWS_SQL) {
    if (failMediaRowDelete) throw new Error("simulated image_asset delete failure");
    const owners = params[1].map(Number);
    for (const id of params[0].map(Number)) {
      const asset = db.assets.get(id);
      // Only rows of the given owners, and only when that owner no longer has an account.
      if (asset && owners.includes(asset.ownerId) && !db.users.has(asset.ownerId)) db.assets.delete(id);
    }
    return { rows: [] };
  }
  throw new Error(`unexpected SQL in account-deletion test: ${text}`);
}

/** Snapshot-based rollback so a failing transaction leaves the fake untouched. */
async function fakeTransaction(callback) {
  db.transactions += 1;
  const snapshot = structuredClone({
    users: db.users,
    rows: db.rows,
    assets: db.assets,
    shades: db.shades,
    shadeAliases: db.shadeAliases,
  });
  try {
    return await callback({ query: fakeQuery });
  } catch (error) {
    Object.assign(db, snapshot);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------
const registeredRoutes = {};
const mockModules = {};
const originalResolve = Module._resolveFilename;
function registerMock(id, exports) {
  mockModules[id] = exports;
}
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};

registerMock("@azure/functions", {
  app: { http: (name, opts) => (registeredRoutes[name] = opts), storageQueue: () => {}, timer: () => {} },
});
registerMock("jose", {
  errors: { JOSEError: class JOSEError extends Error {} },
  createRemoteJWKSet: () => {},
  jwtVerify: async () => {
    throw new Error("JWT validation is not exercised here");
  },
});
const dbMock = { query: fakeQuery, transaction: fakeTransaction, getPool: () => ({}), closePool: async () => {} };
registerMock(path.resolve(__dirname, "../dist/lib/db.js"), dbMock);
registerMock("../lib/db", dbMock);

let storage;
function resetStorage() {
  storage = { deletes: [], listed: [], blobs: new Set(), failDelete: new Set(), failList: false };
  for (const asset of db.assets.values()) {
    if (!asset.storageUrl.startsWith("inline://")) storage.blobs.add(asset.storageUrl);
    if (asset.thumbUrl) storage.blobs.add(asset.thumbUrl);
  }
}
const realBlobStorage = require("../dist/lib/blob-storage");
registerMock("../lib/blob-storage", {
  ...realBlobStorage,
  deleteBlobFromStorageUrl: async (url, options) => {
    assert.deepEqual(options.allowedContainers, ["nail-photos"], "deletes are limited to the user-media container");
    if (storage.failDelete.has(url)) throw new Error("storage down");
    storage.deletes.push(url);
    return storage.blobs.delete(url);
  },
  listUserMediaBlobs: async (prefix) => {
    storage.listed.push(prefix);
    if (storage.failList) throw new Error("list failed");
    return [...storage.blobs]
      .filter((url) => new URL(url).pathname.startsWith(`/nail-photos/${prefix}`))
      .map((url) => ({ name: new URL(url).pathname.replace("/nail-photos/", ""), url }));
  },
});

const telemetry = { events: [], exceptions: [] };
registerMock("../lib/telemetry", {
  trackEvent: (name, properties) => telemetry.events.push({ name, properties }),
  trackException: (error, properties) => telemetry.exceptions.push({ error, properties }),
  trackMetric: () => {},
});
const cache = { polishInvalidations: [], prefixDeletes: [] };
registerMock("../lib/polish-cache", {
  invalidatePolishCachesForUser: async (userId, shadeIds = []) => {
    cache.polishInvalidations.push({ userId, shadeIds });
  },
});
registerMock("../lib/cache", {
  cacheDeleteByPrefix: async (prefix) => {
    cache.prefixDeletes.push(prefix);
  },
});

for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

require("../dist/functions/account");
const { ACCOUNT_DELETE_CONFIRMATION, ACCOUNT_DELETE_IDENTITY_NOTE } = require("swatchwatch-shared");

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function fakeRequest({ userId = USER, body, rawBody } = {}) {
  const headers = new Map();
  if (userId !== null) headers.set("authorization", `Bearer dev:${userId}`);
  return {
    method: "DELETE",
    url: "http://localhost:7071/api/account",
    headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
    params: {},
    query: new URLSearchParams(),
    json: async () => {
      if (rawBody !== undefined) return JSON.parse(rawBody);
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  };
}

function fakeContext() {
  return { log() {}, warn() {}, error() {}, invocationId: "test-invocation" };
}

function call(options) {
  return registeredRoutes["account-delete"].handler(fakeRequest(options), fakeContext());
}

const CONFIRM = { confirm: ACCOUNT_DELETE_CONFIRMATION };

function rowsOf(userId) {
  return Object.fromEntries(USER_TABLES.map((table) => [table, db.rows[table].filter((row) => row.userId === userId).length]));
}

function assertNothingDeleted() {
  assert.ok(db.users.has(USER), "the account row is still there");
  for (const table of USER_TABLES) assert.equal(db.rows[table].length, 3, `${table} is untouched`);
  assert.equal(db.assets.size, 5, "no media row was deleted");
  assert.equal(db.shades.size, 5, "no shade was deleted");
  assert.deepEqual(storage.deletes, [], "no blob was deleted");
  assert.equal(telemetry.events.filter((event) => event.name === "account.deleted").length, 0);
}

const ENV_KEYS = ["AUTH_DEV_BYPASS", "AZURE_STORAGE_CONNECTION", "SOURCE_IMAGE_CONTAINER", "USER_MEDIA_CONTAINER"];
let savedEnv;
beforeEach(() => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.AUTH_DEV_BYPASS = "true";
  process.env.AZURE_STORAGE_CONNECTION =
    "DefaultEndpointsProtocol=https;AccountName=swatchwatchacct;AccountKey=dGVzdA==;EndpointSuffix=core.windows.net";
  delete process.env.SOURCE_IMAGE_CONTAINER;
  delete process.env.USER_MEDIA_CONTAINER;
  resetDb();
  resetStorage();
  telemetry.events.length = 0;
  telemetry.exceptions.length = 0;
  cache.polishInvalidations.length = 0;
  cache.prefixDeletes.length = 0;
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
describe("functions/account — registration and guards", () => {
  it("registers DELETE (+OPTIONS) on account", () => {
    const route = registeredRoutes["account-delete"];
    assert.ok(route);
    assert.equal(route.route, "account");
    assert.deepEqual([...route.methods].sort(), ["DELETE", "OPTIONS"]);
    assert.equal(route.authLevel, "anonymous");
  });

  it("requires authentication", async () => {
    const res = await call({ userId: null, body: CONFIRM });
    assert.equal(res.status, 401);
    assert.equal(db.statements.length, 0);
    assertNothingDeleted();
  });

  it("deletes nothing without the exact confirmation value", async () => {
    const attempts = [
      { body: undefined }, // no body at all
      { rawBody: "{not json" },
      { body: {} },
      { body: { confirm: "delete" } },
      { body: { confirm: "DELETE " } },
      { body: { confirm: true } },
      { body: "DELETE" },
      { body: null },
      { body: [ACCOUNT_DELETE_CONFIRMATION] },
    ];
    for (const attempt of attempts) {
      const res = await call(attempt);
      assert.equal(res.status, 400, JSON.stringify(attempt));
      assert.equal(res.jsonBody.code, "confirmation_required");
    }
    assert.equal(db.transactions, 0, "no transaction was opened");
    assertNothingDeleted();
  });

  it("refuses an admin account with 403 and deletes nothing", async () => {
    const res = await call({ userId: ADMIN, body: CONFIRM });
    assert.equal(res.status, 403);
    assert.equal(res.jsonBody.code, "admin_account");
    assert.ok(db.users.has(ADMIN));
    assertNothingDeleted();
    assert.deepEqual(telemetry.events.map((event) => event.name), ["account.delete_refused"]);
  });

  it("refuses an account that still owns bottle-eval samples with 409", async () => {
    const res = await call({ userId: EVAL_OWNER, body: CONFIRM });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "owns_admin_data");
    assert.ok(db.users.has(EVAL_OWNER));
    assertNothingDeleted();
  });
});

describe("functions/account — deleting", () => {
  it("deletes every row, photo and private shade of the caller and nothing of anyone else", async () => {
    const otherRowsBefore = rowsOf(OTHER);
    storage.blobs.add(mediaUrl("1/nail/upload-without-row.jpg")); // a blob no image_asset row points at

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { deleted: true, message: ACCOUNT_DELETE_IDENTITY_NOTE, mediaPending: 0 });
    assert.equal(db.transactions, 1, "all row deletes ran in one transaction");

    // The caller is gone from every user-owned table.
    assert.ok(!db.users.has(USER));
    for (const [table, count] of Object.entries(rowsOf(USER))) assert.equal(count, 0, `${table} still has the user's rows`);
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202], "only the other user's media rows remain");

    // The other user is untouched: rows, media rows, blobs.
    assert.ok(db.users.has(OTHER));
    assert.deepEqual(rowsOf(OTHER), otherRowsBefore);
    assert.deepEqual([...storage.blobs], [mediaUrl("2/nail/z.jpg")], "only the other user's blob remains");
    for (const url of storage.deletes) {
      assert.ok(new URL(url).pathname.startsWith("/nail-photos/1/"), `deleted outside the caller's folder: ${url}`);
    }
    assert.deepEqual(storage.listed, ["1/"], "only the caller's folder was listed");

    // Shades: only the caller's private shade nothing else uses.
    assert.deepEqual([...db.shades.keys()].sort(), [502, 503, 504, 505]);
    assert.equal(db.shades.get(504).createdBy, OTHER);
    assert.deepEqual(db.shadeAliases, [{ shadeId: 505 }]);
  });

  it("also deletes the photos of an account an admin merged into the caller", async () => {
    const MERGED = 77; // no app_user row any more: the merge deleted it
    // The merge moved the nail photo row to the caller; the image row kept the old owner and folder.
    db.assets.set(301, { ownerId: MERGED, storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, referencedBy: USER });
    db.assets.set(302, { ownerId: MERGED, storageUrl: "inline://capture/c7/m.jpg", thumbUrl: null, referencedBy: USER });
    // Same kind of leftover, but another user's rows point at it: not the caller's to delete.
    db.assets.set(303, { ownerId: 88, storageUrl: mediaUrl("88/nail/o.jpg"), thumbUrl: null, referencedBy: OTHER });
    for (const url of ["77/nail/m.jpg", "88/nail/o.jpg", "77/nail/no-row.jpg"]) storage.blobs.add(mediaUrl(url));

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0);
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 303]);
    assert.deepEqual([...storage.blobs].sort(), [mediaUrl("2/nail/z.jpg"), mediaUrl("88/nail/o.jpg")].sort());
    assert.deepEqual([...storage.listed].sort(), ["1/", "77/"], "only the caller's and the merged account's folders");
  });

  it("invalidates the caller's caches and sends one telemetry event with counts only", async () => {
    await call({ body: CONFIRM });

    assert.deepEqual(cache.polishInvalidations, [{ userId: USER, shadeIds: [] }]);
    assert.deepEqual(cache.prefixDeletes, [`polishes:detail:u:${USER}:`]);

    assert.equal(telemetry.events.length, 1);
    const [event] = telemetry.events;
    assert.equal(event.name, "account.deleted");
    assert.deepEqual(event.properties, {
      inventoryItems: 2,
      manicures: 2,
      captureSessions: 2,
      looks: 2,
      shareLinks: 4, // look_share + wishlist_share
      importSessions: 2,
      privateShades: 1,
      mediaDeleted: 2,
      mediaFailed: 0,
      mediaLeftInPlace: 0,
      strayBlobsDeleted: 0,
      blobsRemaining: 0,
      blobListFailed: false,
    });
    for (const [key, value] of Object.entries(event.properties)) {
      assert.ok(typeof value === "number" || typeof value === "boolean", `${key} must be a count or flag`);
      assert.ok(!/user|email|name|handle/i.test(key), `${key} looks like personal data`);
    }
  });

  it("deletes the blobs only after the rows are committed", async () => {
    failAccountDelete = true;
    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 500);
    assert.equal(res.jsonBody.error, "Failed to delete account");
    assertNothingDeleted(); // rolled back, and no blob was touched
    assert.deepEqual(storage.listed, []);
    assert.deepEqual(cache.polishInvalidations, []);
  });

  it("keeps the image_asset row of a blob that could not be deleted, for the orphan-media sweep", async () => {
    storage.failDelete.add(mediaUrl("1/nail/a.jpg"));

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200, "the account is gone, so the answer is still a success");
    assert.equal(res.jsonBody.mediaPending, 1);
    assert.ok(!db.users.has(USER));
    assert.deepEqual([...db.assets.keys()].sort(), [101, 201, 202], "the failed photo keeps its row; the rest are gone");
    assert.equal(db.assets.get(101).ownerId, USER);
    assert.ok(storage.blobs.has(mediaUrl("1/nail/a.jpg")));
    const [event] = telemetry.events.filter((e) => e.name === "account.deleted");
    assert.equal(event.properties.mediaFailed, 1);
    assert.equal(event.properties.blobsRemaining, 1);
  });

  it("still answers 200 when the folder cannot be listed or the media rows cannot be removed", async () => {
    storage.failList = true;
    failMediaRowDelete = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0, "every known blob was deleted");
    assert.ok(!db.users.has(USER));
    // Blobs gone, rows left: the sweep deletes a row whose blob is already missing.
    assert.deepEqual([...storage.blobs], [mediaUrl("2/nail/z.jpg")]);
    assert.deepEqual([...db.assets.keys()].sort(), [101, 102, 201, 202]);
    assert.equal(telemetry.events.find((e) => e.name === "account.deleted").properties.blobListFailed, true);
  });

  it("does not look for blobs when no storage account is configured", async () => {
    delete process.env.AZURE_STORAGE_CONNECTION;
    const res = await call({ body: CONFIRM });
    assert.equal(res.status, 200);
    assert.deepEqual(storage.listed, []);
  });

  it("the deleted id no longer signs in (dev bypass), and a second delete cannot touch another user", async () => {
    assert.equal((await call({ body: CONFIRM })).status, 200);
    const otherRows = rowsOf(OTHER);
    const again = await call({ body: CONFIRM });
    assert.equal(again.status, 401);
    assert.deepEqual(rowsOf(OTHER), otherRows);
  });
});

describe("lib/account-deletion", () => {
  it("scopes every statement to the caller", () => {
    for (const step of lib.USER_OWNED_DELETES) {
      assert.match(step.sql, new RegExp(`^DELETE FROM ${step.table} WHERE user_id = \\$1$`), step.table);
    }
    assert.match(lib.DELETE_ACCOUNT_SQL, /DELETE FROM app_user\s+WHERE user_id = \$1/);
    // Media: the caller's own rows, or rows of an account that no longer exists which only the
    // caller's rows point at. Never a row whose owner still has an account.
    assert.match(lib.SELECT_USER_MEDIA_SQL, /ia\.owner_type = 'user'\s+AND \(\s+ia\.owner_id = \$1\s+OR \(\s+NOT EXISTS \(SELECT 1 FROM app_user u WHERE u\.user_id = ia\.owner_id\)/);
    assert.equal((lib.SELECT_USER_MEDIA_SQL.match(/user_id = \$1/g) || []).length, 3, "nail photo, mani and capture frame of the caller");
    assert.equal((lib.SELECT_USER_MEDIA_SQL.match(/user_id <> \$1/g) || []).length, 3, "and of nobody else");
    assert.match(lib.DELETE_BLOBLESS_MEDIA_SQL, /ia\.image_id = ANY\(\$1::bigint\[\]\)\s+AND ia\.owner_type = 'user'\s+AND ia\.owner_id = ANY\(\$2::bigint\[\]\)\s+AND ia\.storage_url LIKE 'inline:\/\/%'/);
    assert.match(lib.DELETE_MEDIA_ROWS_SQL, /ia\.owner_type = 'user'\s+AND ia\.owner_id = ANY\(\$2::bigint\[\]\)\s+AND NOT EXISTS \(SELECT 1 FROM app_user u WHERE u\.user_id = ia\.owner_id\)/);
    assert.match(lib.SELECT_PRIVATE_SHADES_SQL, /s\.created_by_user_id = \$1\s+AND s\.status = 'user_submitted'/);
    assert.match(lib.DELETE_PRIVATE_SHADES_SQL, /created_by_user_id = \$2\s+AND status = 'user_submitted'/);
  });

  it("lists the user-owned tables with a foreign key to app_user", () => {
    assert.deepEqual([...USER_TABLES].sort(), [
      "capture_answer",
      "capture_session",
      "click_event",
      "inventory_event",
      "look_share",
      "manicure",
      "polish_import_session",
      "user_external_identities",
      "user_inventory_item",
      "user_look",
      "user_shade_barcode",
      "user_submission",
      "wishlist_share",
    ]);
  });

  it("reports not_found when the account row is already gone", async () => {
    const outcome = await lib.deleteAccountRows({ query: fakeQuery }, 999);
    assert.deepEqual(outcome, { status: "not_found" });
    assert.equal(db.statements.length, 1, "nothing ran after the lock found no row");
  });

  it("leaves a media row in unknown storage in place and counts it", async () => {
    db.assets.set(104, { ownerId: USER, storageUrl: `${ACCOUNT}/some-other-container/1/x.jpg`, thumbUrl: null });
    db.assets.set(105, { ownerId: USER, storageUrl: mediaUrl("2/nail/not-my-folder.jpg"), thumbUrl: null });
    const outcome = await lib.deleteAccountRows({ query: fakeQuery }, USER);
    assert.equal(outcome.status, "deleted");
    assert.deepEqual(outcome.media.map((asset) => asset.imageId), ["101", "102"]);
    assert.equal(outcome.mediaLeftInPlace, 2);
  });

  it("deleteUserMedia never deletes a blob outside the user's own folder", async () => {
    db.users.delete(USER); // phase 2 runs after the account row is gone
    const deleted = [];
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async (url) => {
          deleted.push(url);
          return true;
        },
        listBlobs: async () => [
          { name: "2/nail/z.jpg", url: mediaUrl("2/nail/z.jpg") },
          { name: "1/x.jpg", url: `${ACCOUNT}/source-images/1/x.jpg` },
          { name: "1/stray.jpg", url: mediaUrl("1/stray.jpg") },
        ],
      },
      USER,
      [
        { imageId: "201", storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null, ownerId: USER },
        { imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: mediaUrl("2/nail/z.jpg"), ownerId: USER },
        { imageId: "900", storageUrl: `${ACCOUNT}/source-images/1/catalog.jpg`, thumbUrl: null, ownerId: USER },
      ]
    );
    assert.deepEqual(deleted, [mediaUrl("1/nail/a.jpg"), mediaUrl("1/stray.jpg")]);
    assert.deepEqual(result, { assetsDeleted: 1, assetsFailed: 0, strayBlobsDeleted: 1, blobsRemaining: 0, listFailed: false });
    assert.ok(db.assets.has(201), "another user's media row is never deleted");
    assert.ok(!db.assets.has(101));
  });

  it("deleteUserMedia counts blobs that are still there after a failed delete", async () => {
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async () => {
          throw new Error("storage down");
        },
        listBlobs: async () => [{ name: "1/nail/a.jpg", url: mediaUrl("1/nail/a.jpg") }],
      },
      USER,
      [{ imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null, ownerId: USER }]
    );
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 1, strayBlobsDeleted: 0, blobsRemaining: 1, listFailed: false });
    assert.ok(db.assets.has(101), "the row stays for the orphan-media sweep");
  });

  it("deleteUserMedia leaves a folder alone when its owner still has an account", async () => {
    db.users.delete(USER);
    const deleted = [];
    const listed = [];
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async (url) => {
          deleted.push(url);
          return true;
        },
        listBlobs: async (prefix) => {
          listed.push(prefix);
          return [];
        },
      },
      USER,
      // A row that claims to belong to OTHER, who still exists: must never be touched.
      [{ imageId: "201", storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null, ownerId: OTHER }]
    );
    assert.deepEqual(deleted, []);
    assert.deepEqual(listed, ["1/"]);
    assert.equal(result.assetsFailed, 1);
    assert.ok(db.assets.has(201));
  });

  it("deleteUserMedia leaves merged-account photos to the sweep when the owner check fails", async () => {
    db.users.delete(USER);
    failLiveOwnerCheck = true;
    const deleted = [];
    const result = await lib.deleteUserMedia(
      { query: fakeQuery, deleteBlob: async (url) => (deleted.push(url), true), listBlobs: async () => [] },
      USER,
      [{ imageId: "301", storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, ownerId: 77 }]
    );
    assert.deepEqual(deleted, []);
    assert.equal(result.assetsFailed, 1);
  });
});

describe("lib/blob-storage — listUserMediaBlobs", () => {
  const { parseBlobListPage, listUserMediaBlobs } = realBlobStorage;
  const transport = require("../dist/lib/storage-http").blobStorageTransport;
  let originalFetch;
  beforeEach(() => {
    originalFetch = transport.fetch;
  });
  afterEach(() => {
    transport.fetch = originalFetch;
  });

  const page = (names, nextMarker = "") =>
    `<?xml version="1.0" encoding="utf-8"?><EnumerationResults><Blobs>${names
      .map((name) => `<Blob><Name>${name}</Name><Properties><Content-Length>1</Content-Length></Properties></Blob>`)
      .join("")}</Blobs><NextMarker>${nextMarker}</NextMarker></EnumerationResults>`;

  it("parses names (XML-unescaped) and the next marker", () => {
    assert.deepEqual(parseBlobListPage(page(["1/a.jpg", "1/b &amp; c.jpg"], "next-1")), {
      names: ["1/a.jpg", "1/b & c.jpg"],
      nextMarker: "next-1",
    });
    assert.deepEqual(parseBlobListPage(page([])), { names: [], nextMarker: null });
  });

  it("lists every page of the user-media container under the prefix", async () => {
    const requests = [];
    transport.fetch = async (url) => {
      const parsed = new URL(url);
      requests.push(parsed);
      return parsed.searchParams.get("marker")
        ? new Response(page(["7/capture/c/two.jpg", "70/not-this-folder.jpg"]), { status: 200 })
        : new Response(page(["7/nail/one.jpg"], "m2"), { status: 200 });
    };

    const blobs = await listUserMediaBlobs("7/");

    assert.deepEqual(blobs, [
      { name: "7/nail/one.jpg", url: mediaUrl("7/nail/one.jpg") },
      { name: "7/capture/c/two.jpg", url: mediaUrl("7/capture/c/two.jpg") },
    ]);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.pathname, "/nail-photos");
      assert.equal(request.searchParams.get("restype"), "container");
      assert.equal(request.searchParams.get("comp"), "list");
      assert.equal(request.searchParams.get("prefix"), "7/");
    }
    assert.equal(requests[1].searchParams.get("marker"), "m2");
  });

  it("treats a missing container as empty and refuses a prefix that is not a folder", async () => {
    transport.fetch = async () => new Response("<Error/>", { status: 404 });
    assert.deepEqual(await listUserMediaBlobs("7/"), []);
    for (const prefix of ["", "7", "/", "../", "7/../8/", "7/a b/"]) {
      await assert.rejects(() => listUserMediaBlobs(prefix), /folder path/, JSON.stringify(prefix));
    }
  });
});
