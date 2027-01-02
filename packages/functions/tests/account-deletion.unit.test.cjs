/**
 * Self-serve account deletion (#539): `DELETE /api/account` (functions/account) and its two
 * phases in lib/account-deletion. The admin route that runs the same two phases (#1214) is tested
 * in admin-users.unit.test.cjs; the rule for a stored admin role is tested here.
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
const FRAME_OWNER = 5; // a regular user whose frames sit in another admin's bottle-eval sample

const lib = require("../dist/lib/account-deletion");

// ---------------------------------------------------------------------------
// Fake DB
// ---------------------------------------------------------------------------
const USER_TABLES = lib.USER_OWNED_DELETES.map((step) => step.table);
let db;
let failAccountDelete = false;
let failMediaRowDelete = false;
let failLiveOwnerCheck = false;
let failAfterCommit = false;
let failExistsCheck = false;

function resetDb() {
  failAccountDelete = false;
  failMediaRowDelete = false;
  failLiveOwnerCheck = false;
  failAfterCommit = false;
  failExistsCheck = false;
  db = {
    statements: [],
    transactions: 0,
    users: new Map([
      [USER, { role: "user" }],
      [OTHER, { role: "user" }],
      [ADMIN, { role: "admin" }],
      [EVAL_OWNER, { role: "user" }],
      [FRAME_OWNER, { role: "user" }],
    ]),
    evalSampleOwners: [EVAL_OWNER],
    featureListUserIds: [USER, OTHER],
    // image ids that a bottle_eval_frame row points at (the sample belongs to someone else).
    evalFrameImages: new Set([601]),
    // table -> [{ userId }]: two rows each for the deleted user, one for the other user.
    rows: Object.fromEntries(USER_TABLES.map((table) => [table, [{ userId: USER }, { userId: USER }, { userId: OTHER }]])),
    assets: new Map([
      [101, { ownerId: USER, storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null }],
      [102, { ownerId: USER, storageUrl: mediaUrl("1/capture/c1/b.jpg"), thumbUrl: mediaUrl("1/capture/c1/b.thumb.jpg") }],
      [103, { ownerId: USER, storageUrl: "inline://capture/c2/abc.jpg", thumbUrl: null }],
      [201, { ownerId: OTHER, storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null }],
      [202, { ownerId: OTHER, storageUrl: "inline://capture/c9/zzz.jpg", thumbUrl: null }],
      [601, { ownerId: FRAME_OWNER, storageUrl: mediaUrl("5/bottle-eval/9/f.jpg"), thumbUrl: null }],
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
    if (failExistsCheck && !db.inTransaction) throw new Error("simulated account check failure");
    const user = db.users.get(Number(params[0]));
    return { rows: user ? [{ role: user.role, suspended: user.suspended === true, email: user.email ?? null }] : [] };
  }
  if (text === lib.OWNS_BOTTLE_EVAL_SQL) {
    const caller = Number(params[0]);
    const ownsFrames = [...db.evalFrameImages].some((imageId) => db.assets.get(imageId)?.ownerId === caller);
    return { rows: [{ ownsEvalSamples: db.evalSampleOwners.includes(caller) || ownsFrames }] };
  }
  if (text === lib.SELECT_USER_MEDIA_SQL) {
    // The user's own rows, plus rows of an account that no longer exists which only the user's
    // rows point at (`referencedBy`: what an admin merge leaves behind). Never a row that a
    // swatch, a bottle-eval frame or another user's submission points at (`keptByOthers`), nor
    // one that another user's nail photo, mani or capture frame points at (`referencedBy`).
    const caller = Number(params[0]);
    const rows = [...db.assets]
      .filter(([, asset]) => asset.ownerId === caller || (!db.users.has(asset.ownerId) && asset.referencedBy === caller))
      .filter(([, asset]) => asset.referencedBy === undefined || asset.referencedBy === caller)
      .filter(([imageId, asset]) => !asset.keptByOthers && !db.evalFrameImages.has(imageId))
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
  if (text === lib.REMOVE_FROM_FEATURE_FLAGS_SQL) {
    db.featureListUserIds = db.featureListUserIds.filter((id) => id !== Number(params[0]));
    return { rows: [] };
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
      // Only rows of the given owners, only when that owner no longer has an account, and never a
      // row something else still points at.
      const referenced = asset && (asset.keptByOthers || db.evalFrameImages.has(id));
      if (asset && owners.includes(asset.ownerId) && !db.users.has(asset.ownerId) && !referenced) db.assets.delete(id);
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
  let result;
  db.inTransaction = true;
  try {
    result = await callback({ query: fakeQuery });
  } catch (error) {
    Object.assign(db, snapshot);
    throw error;
  } finally {
    db.inTransaction = false;
  }
  // The commit was applied, but its acknowledgement never arrived.
  if (failAfterCommit) throw new Error("Connection terminated unexpectedly");
  return result;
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
/** A module of `lib/`, as the handlers (`../lib/x`) and as other `lib/` modules (`./x`) ask for it. */
function registerLibMock(name, exports) {
  registerMock(`../lib/${name}`, exports);
  registerMock(path.resolve(__dirname, `../dist/lib/${name}.js`), exports);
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
registerLibMock("db", dbMock);

let storage;
function resetStorage() {
  storage = { deletes: [], blobs: new Set(), failDelete: new Set() };
  for (const asset of db.assets.values()) {
    if (!asset.storageUrl.startsWith("inline://")) storage.blobs.add(asset.storageUrl);
    if (asset.thumbUrl) storage.blobs.add(asset.thumbUrl);
  }
}
const realBlobStorage = require("../dist/lib/blob-storage");
registerLibMock("blob-storage", {
  ...realBlobStorage,
  deleteBlobFromStorageUrl: async (url, options) => {
    assert.deepEqual(options.allowedContainers, ["nail-photos"], "deletes are limited to the user-media container");
    if (storage.failDelete.has(url)) throw new Error("storage down");
    storage.deletes.push(url);
    return storage.blobs.delete(url);
  },
});

const telemetry = { events: [], exceptions: [] };
registerLibMock("telemetry", {
  // lib/auth shares this stand-in; its own sign-in events are not what these tests count.
  trackEvent: (name, properties) => name.startsWith("auth.") || telemetry.events.push({ name, properties }),
  trackException: (error, properties) => telemetry.exceptions.push({ error, properties }),
  trackMetric: () => {},
});
const cache = { polishInvalidations: [], prefixDeletes: [] };
registerLibMock("polish-cache", {
  invalidatePolishCachesForUser: async (userId, shadeIds = []) => {
    cache.polishInvalidations.push({ userId, shadeIds });
  },
});
registerLibMock("cache", {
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

function fakeContext(overrides = {}) {
  return { log() {}, warn() {}, error() {}, invocationId: "test-invocation", ...overrides };
}

function call(options, contextOverrides) {
  return registeredRoutes.account.handler(fakeRequest(options), fakeContext(contextOverrides));
}

const CONFIRM = { confirm: ACCOUNT_DELETE_CONFIRMATION };
const OTHER_BLOB = mediaUrl("2/nail/z.jpg");
const FRAME_BLOB = mediaUrl("5/bottle-eval/9/f.jpg");

function rowsOf(userId) {
  return Object.fromEntries(USER_TABLES.map((table) => [table, db.rows[table].filter((row) => row.userId === userId).length]));
}

function assertNothingDeleted() {
  assert.ok(db.users.has(USER), "the account row is still there");
  for (const table of USER_TABLES) assert.equal(db.rows[table].length, 3, `${table} is untouched`);
  assert.equal(db.assets.size, 6, "no media row was deleted");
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
  it("registers the start, profile and deletion methods (+OPTIONS) on account", () => {
    const route = registeredRoutes.account;
    assert.ok(route);
    assert.equal(route.route, "account");
    assert.deepEqual([...route.methods].sort(), ["DELETE", "GET", "OPTIONS", "PATCH", "POST"]);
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

  it("refuses an admin account whatever else the body says: only an admin can call its role out of date (#1214)", async () => {
    db.users.get(ADMIN).suspended = true;
    const res = await call({ userId: ADMIN, body: { ...CONFIRM, staleAdminRole: true } });
    assert.equal(res.status, 403);
    assert.equal(res.jsonBody.code, "admin_account");
    assertNothingDeleted();
  });

  it("refuses an account that still owns bottle-eval samples with 409", async () => {
    const res = await call({ userId: EVAL_OWNER, body: CONFIRM });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "owns_admin_data");
    assert.ok(db.users.has(EVAL_OWNER));
    assertNothingDeleted();
  });

  it("refuses an account whose frames sit in another admin's bottle-eval sample with 409", async () => {
    // The frame's image is stored under the uploader's id: deleting it would cascade to the frame.
    const res = await call({ userId: FRAME_OWNER, body: CONFIRM });
    assert.equal(res.status, 409);
    assert.equal(res.jsonBody.code, "owns_admin_data");
    assert.ok(db.users.has(FRAME_OWNER));
    assertNothingDeleted();
    assert.ok(storage.blobs.has(FRAME_BLOB));
  });
});

describe("functions/account — deleting", () => {
  it("deletes every row, photo and private shade of the caller and nothing of anyone else", async () => {
    const otherRowsBefore = rowsOf(OTHER);
    // A blob in the caller's folder that no image_asset row names. In a database that is not the
    // one this storage account belongs to, this is another, living person's photo.
    const NO_ROW = mediaUrl("1/nail/no-row-in-this-database.jpg");
    storage.blobs.add(NO_ROW);

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { deleted: true, message: ACCOUNT_DELETE_IDENTITY_NOTE, mediaPending: 0 });
    assert.equal(db.transactions, 1, "all row deletes ran in one transaction");

    // The caller is gone from every user-owned table.
    assert.ok(!db.users.has(USER));
    for (const [table, count] of Object.entries(rowsOf(USER))) assert.equal(count, 0, `${table} still has the user's rows`);
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 601], "only other users' media rows remain");

    // The other user is untouched: rows, media rows, blobs.
    assert.ok(db.users.has(OTHER));
    assert.deepEqual(rowsOf(OTHER), otherRowsBefore);
    assert.deepEqual(
      storage.deletes.sort(),
      [mediaUrl("1/capture/c1/b.jpg"), mediaUrl("1/capture/c1/b.thumb.jpg"), mediaUrl("1/nail/a.jpg")].sort(),
      "exactly the blobs the caller's image_asset rows name"
    );
    assert.deepEqual(
      [...storage.blobs].sort(),
      [OTHER_BLOB, FRAME_BLOB, NO_ROW].sort(),
      "a blob without a row is never deleted, even in the caller's own folder"
    );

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
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 303, 601]);
    assert.deepEqual(
      [...storage.blobs].sort(),
      [OTHER_BLOB, FRAME_BLOB, mediaUrl("88/nail/o.jpg"), mediaUrl("77/nail/no-row.jpg")].sort(),
      "the merged photo the caller's rows point at is gone; nothing without a row is touched"
    );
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
      blobsRemaining: 0,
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
    assert.equal(res.jsonBody.code, "delete_failed", "tells a client that nothing was deleted");
    assertNothingDeleted(); // rolled back, and no blob was touched
    assert.deepEqual(cache.polishInvalidations, []);
  });

  it("does not claim that nothing was deleted when the failure came after the commit", async () => {
    failAfterCommit = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 500);
    assert.equal(res.jsonBody.code, undefined, "no delete_failed: the account is gone");
    assert.ok(!db.users.has(USER));
    assert.deepEqual(storage.deletes, [], "the photos' rows are still there for the orphan-media sweep");
    assert.deepEqual([...db.assets.keys()].sort(), [101, 102, 201, 202, 601]);
    assert.deepEqual(cache.polishInvalidations, [{ userId: USER, shadeIds: [] }], "the deleted user's caches are dropped");
    assert.deepEqual(telemetry.events.map((e) => e.name), ["account.deleted_unconfirmed"]);
  });

  it("does not claim that nothing was deleted when the account cannot be read after a failure", async () => {
    failAccountDelete = true;
    failExistsCheck = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 500);
    assert.equal(res.jsonBody.code, undefined);
    assert.deepEqual(telemetry.events, []);
  });

  it("strips the storage response body, which can name the folder, from what it logs and tracks", async () => {
    storage.failDelete.add(mediaUrl("1/nail/a.jpg"));
    const realDelete = mockModules["../lib/blob-storage"].deleteBlobFromStorageUrl;
    mockModules["../lib/blob-storage"].deleteBlobFromStorageUrl = async (url, options) => {
      if (storage.failDelete.has(url)) {
        throw new Error("Blob delete failed: 403 Forbidden <?xml version=\"1.0\"?><Error><AuthenticationErrorDetail>/acct/nail-photos/1/nail/a.jpg</AuthenticationErrorDetail></Error>");
      }
      return realDelete(url, options);
    };
    try {
      const warnings = [];
      const res = await call({ body: CONFIRM }, { warn: (...args) => warnings.push(args.join(" ")) });
      assert.equal(res.status, 200);
      const text = JSON.stringify([warnings, telemetry.exceptions.map((e) => e.error.message)]);
      assert.ok(telemetry.exceptions.length >= 1);
      assert.equal(text.includes("nail-photos/1/"), false, text);
      assert.ok(text.includes("Blob delete failed: 403 Forbidden"), text);
    } finally {
      mockModules["../lib/blob-storage"].deleteBlobFromStorageUrl = realDelete;
    }
  });

  it("keeps the image_asset row of a blob that could not be deleted, for the orphan-media sweep", async () => {
    storage.failDelete.add(mediaUrl("1/nail/a.jpg"));

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200, "the account is gone, so the answer is still a success");
    assert.equal(res.jsonBody.mediaPending, 1);
    assert.ok(!db.users.has(USER));
    assert.deepEqual([...db.assets.keys()].sort(), [101, 201, 202, 601], "the failed photo keeps its row; the rest are gone");
    assert.equal(db.assets.get(101).ownerId, USER);
    assert.ok(storage.blobs.has(mediaUrl("1/nail/a.jpg")));
    const [event] = telemetry.events.filter((e) => e.name === "account.deleted");
    assert.equal(event.properties.mediaFailed, 1);
    assert.equal(event.properties.blobsRemaining, 1);
  });

  it("keeps the caller's own photo that another user's row points at, row and blob", async () => {
    // Not reachable through the API; an admin merge or a manual repair can leave it.
    db.assets.set(320, { ownerId: USER, storageUrl: mediaUrl("1/nail/lent.jpg"), thumbUrl: null, referencedBy: OTHER });
    storage.blobs.add(mediaUrl("1/nail/lent.jpg"));

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0);
    assert.ok(db.assets.has(320));
    assert.ok(storage.blobs.has(mediaUrl("1/nail/lent.jpg")));
  });

  it("still answers 200 when the media rows cannot be removed", async () => {
    failMediaRowDelete = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0, "every known blob was deleted");
    assert.ok(!db.users.has(USER));
    // Blobs gone, rows left: the sweep deletes a row whose blob is already missing.
    assert.deepEqual([...storage.blobs].sort(), [OTHER_BLOB, FRAME_BLOB].sort());
    assert.deepEqual([...db.assets.keys()].sort(), [101, 102, 201, 202, 601]);
  });

  it("keeps a photo whose row is kept, row and blob, in the caller's folder and in a merged account's", async () => {
    const MERGED = 77;
    // The merged account's photo that the caller's rows point at goes; its bottle-eval frame in
    // another admin's sample and a photo a swatch points at stay, rows and blobs.
    db.assets.set(301, { ownerId: MERGED, storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, referencedBy: USER });
    db.assets.set(310, { ownerId: MERGED, storageUrl: mediaUrl("77/bottle-eval/5/g.jpg"), thumbUrl: null });
    db.evalFrameImages.add(310);
    db.assets.set(311, { ownerId: USER, storageUrl: mediaUrl("1/nail/swatched.jpg"), thumbUrl: null, keptByOthers: true });
    for (const name of ["77/nail/m.jpg", "77/bottle-eval/5/g.jpg", "1/nail/swatched.jpg"]) storage.blobs.add(mediaUrl(name));

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0);
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 310, 311, 601]);
    assert.deepEqual(
      [...storage.blobs].sort(),
      [OTHER_BLOB, FRAME_BLOB, mediaUrl("77/bottle-eval/5/g.jpg"), mediaUrl("1/nail/swatched.jpg")].sort(),
      "a blob is only ever deleted through its row"
    );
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
    assert.equal((lib.SELECT_USER_MEDIA_SQL.match(/user_id <> \$1/g) || []).length, 4, "and of nobody else, nor another user's submission");
    // The "nobody else's row points at it" guards apply to the caller's own rows too: they sit
    // outside the `owner_id = $1 OR (...)` group, at the statement's top level.
    assert.match(
      lib.SELECT_USER_MEDIA_SQL,
      /\n {4}\)\n {4}AND NOT EXISTS \(\n {6}SELECT 1 FROM inventory_nail_photo np[\s\S]*?ui\.user_id <> \$1\n {4}\)\n {4}AND NOT EXISTS \(SELECT 1 FROM manicure m WHERE m\.photo_image_id = ia\.image_id AND m\.user_id <> \$1\)\n {4}AND NOT EXISTS \(\n {6}SELECT 1 FROM capture_frame cf/
    );
    // A row that shared or admin data points at is never taken, and never fails the row delete.
    for (const sql of [lib.SELECT_USER_MEDIA_SQL, lib.DELETE_MEDIA_ROWS_SQL]) {
      assert.match(sql, /NOT EXISTS \(\s*SELECT 1 FROM swatch sw WHERE sw\.image_id_original = ia\.image_id OR sw\.image_id_normalized = ia\.image_id\s*\)/);
      assert.match(sql, /NOT EXISTS \(SELECT 1 FROM bottle_eval_frame f WHERE f\.image_id = ia\.image_id\)/);
      assert.match(sql, /FROM submission_media sm/);
    }
    assert.match(lib.OWNS_BOTTLE_EVAL_SQL, /bottle_eval_sample WHERE created_by_user_id = \$1/);
    assert.match(lib.OWNS_BOTTLE_EVAL_SQL, /FROM bottle_eval_frame f\s+JOIN image_asset ia ON ia\.image_id = f\.image_id\s+WHERE ia\.owner_type = 'user' AND ia\.owner_id = \$1/);
    assert.match(lib.DELETE_BLOBLESS_MEDIA_SQL, /ia\.image_id = ANY\(\$1::bigint\[\]\)\s+AND ia\.owner_type = 'user'\s+AND ia\.owner_id = ANY\(\$2::bigint\[\]\)\s+AND ia\.storage_url LIKE 'inline:\/\/%'/);
    assert.match(lib.DELETE_MEDIA_ROWS_SQL, /ia\.owner_type = 'user'\s+AND ia\.owner_id = ANY\(\$2::bigint\[\]\)\s+AND NOT EXISTS \(SELECT 1 FROM app_user u WHERE u\.user_id = ia\.owner_id\)/);
    assert.match(lib.SELECT_PRIVATE_SHADES_SQL, /s\.created_by_user_id = \$1\s+AND s\.status = 'user_submitted'/);
    assert.match(lib.DELETE_PRIVATE_SHADES_SQL, /created_by_user_id = \$2\s+AND status = 'user_submitted'/);
  });

  it("keeps a private shade that another user's Rapid Add session accepted", () => {
    assert.match(
      lib.SELECT_PRIVATE_SHADES_SQL,
      /NOT EXISTS \(\s*SELECT 1 FROM capture_session cs\s+WHERE cs\.accepted_entity_type = 'shade' AND cs\.accepted_entity_id = s\.shade_id AND cs\.user_id <> \$1\s*\)/
    );
  });

  it("lists the user-owned tables with a foreign key to app_user", () => {
    assert.deepEqual([...USER_TABLES].sort(), [
      "capture_answer",
      "capture_frame_attempt",
      "capture_session",
      "click_event",
      "email_message",
      "inventory_event",
      "look_share",
      "manicure",
      "polish_import_session",
      "storage_place",
      "user_email_preference",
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

  it("reports the stored role of the account it deleted", async () => {
    const outcome = await lib.deleteAccountRows({ query: fakeQuery }, USER);
    assert.equal(outcome.status, "deleted");
    assert.equal(outcome.role, "user");
  });

  it("reports the stored email of the account it deleted, or null when there is none", async () => {
    db.users.set(USER, { role: "user", email: "leaver@test.dev" });
    const withEmail = await lib.deleteAccountRows({ query: fakeQuery }, USER);
    assert.equal(withEmail.status, "deleted");
    assert.equal(withEmail.email, "leaver@test.dev");

    const without = await lib.deleteAccountRows({ query: fakeQuery }, OTHER);
    assert.equal(without.status, "deleted");
    assert.equal(without.email, null);
  });

  it("deletes an admin row only when it is suspended and the caller says its role is out of date (#1214)", async () => {
    const refused = { status: "refused", reason: "admin_account" };
    const attempt = (options) => lib.deleteAccountRows({ query: fakeQuery }, ADMIN, options);

    // Active: refused whatever the caller says.
    assert.deepEqual(await attempt(), refused);
    assert.deepEqual(await attempt({ staleAdminRole: true }), refused);

    // Suspended, but nobody said the role is out of date.
    db.users.get(ADMIN).suspended = true;
    assert.deepEqual(await attempt(), refused);
    assert.deepEqual(await attempt({ staleAdminRole: false }), refused);
    assert.ok(db.users.has(ADMIN), "nothing was deleted by the refused tries");
    assert.ok(!db.statements.some((entry) => /^\s*(DELETE|UPDATE)/.test(entry.sql)), "and nothing was written");

    const outcome = await attempt({ staleAdminRole: true });
    assert.equal(outcome.status, "deleted");
    assert.equal(outcome.role, "admin");
    assert.ok(!db.users.has(ADMIN));
  });

  it("still refuses a suspended admin that owns bottle-eval samples", async () => {
    db.users.set(EVAL_OWNER, { role: "admin", suspended: true });
    const outcome = await lib.deleteAccountRows({ query: fakeQuery }, EVAL_OWNER, { staleAdminRole: true });
    assert.deepEqual(outcome, { status: "refused", reason: "owns_admin_data" });
    assert.ok(db.users.has(EVAL_OWNER));
  });

  it("leaves a media row in unknown storage in place and counts it", async () => {
    db.assets.set(104, { ownerId: USER, storageUrl: `${ACCOUNT}/some-other-container/1/x.jpg`, thumbUrl: null });
    db.assets.set(105, { ownerId: USER, storageUrl: mediaUrl("2/nail/not-my-folder.jpg"), thumbUrl: null });
    const outcome = await lib.deleteAccountRows({ query: fakeQuery }, USER);
    assert.equal(outcome.status, "deleted");
    assert.deepEqual(outcome.media.map((asset) => asset.imageId), ["101", "102"]);
    assert.equal(outcome.mediaLeftInPlace, 2);
    assert.deepEqual(db.featureListUserIds, [OTHER], "taken off the features limited to named people (#969)");
  });

  it("deleteUserMedia deletes only what its rows name, and never outside the folder of the row's owner", async () => {
    db.users.delete(USER); // phase 2 runs after the account row is gone
    const deleted = [];
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async (url) => {
          deleted.push(url);
          return true;
        },
      },
      USER,
      [
        { imageId: "201", storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null, ownerId: USER },
        { imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: mediaUrl("2/nail/z.jpg"), ownerId: USER },
        { imageId: "900", storageUrl: `${ACCOUNT}/source-images/1/catalog.jpg`, thumbUrl: null, ownerId: USER },
      ]
    );
    assert.deepEqual(deleted, [mediaUrl("1/nail/a.jpg")]);
    assert.deepEqual(result, { assetsDeleted: 1, assetsFailed: 0, blobsRemaining: 0 });
    assert.ok(db.assets.has(201), "another user's media row is never deleted");
    assert.ok(!db.assets.has(101));
  });

  it("deleteUserMedia has no way to list or empty a folder", () => {
    // Row-driven on purpose: see the header of lib/account-deletion.ts.
    assert.equal(realBlobStorage.listUserMediaBlobs, undefined);
    assert.equal(lib.deleteUserMedia.length, 3);
  });

  it("deleteUserMedia counts blobs that are still there after a failed delete", async () => {
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async () => {
          throw new Error("storage down");
        },
      },
      USER,
      [{ imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null, ownerId: USER }]
    );
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 1, blobsRemaining: 1 });
    assert.ok(db.assets.has(101), "the row stays for the orphan-media sweep");
  });

  it("deleteUserMedia leaves a photo alone when its owner still has an account", async () => {
    db.users.delete(USER);
    const deleted = [];
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async (url) => {
          deleted.push(url);
          return true;
        },
      },
      USER,
      // A row that claims to belong to OTHER, who still exists: must never be touched.
      [{ imageId: "201", storageUrl: mediaUrl("2/nail/z.jpg"), thumbUrl: null, ownerId: OTHER }]
    );
    assert.deepEqual(deleted, []);
    assert.equal(result.assetsFailed, 1);
    assert.ok(db.assets.has(201));
  });

  it("deleteUserMedia leaves merged-account photos to the sweep when the owner check fails", async () => {
    db.users.delete(USER);
    failLiveOwnerCheck = true;
    const deleted = [];
    const result = await lib.deleteUserMedia(
      { query: fakeQuery, deleteBlob: async (url) => (deleted.push(url), true) },
      USER,
      [{ imageId: "301", storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, ownerId: 77 }]
    );
    assert.deepEqual(deleted, []);
    assert.equal(result.assetsFailed, 1);
  });
});

describe("lib/account-deletion — blobsRemaining counts each blob still in storage once", () => {
  it("counts the photos it had to skip, and a thumbnail that failed on its own", async () => {
    db.users.delete(USER);
    failLiveOwnerCheck = true; // the merged account cannot be confirmed gone: its photos are skipped
    const thumb = mediaUrl("1/capture/c1/b.thumb.jpg");
    const deleted = [];
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async (url) => {
          if (url === thumb) throw new Error("storage down");
          deleted.push(url);
          return true;
        },
      },
      USER,
      [
        { imageId: "102", storageUrl: mediaUrl("1/capture/c1/b.jpg"), thumbUrl: thumb, ownerId: USER },
        { imageId: "301", storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: mediaUrl("77/nail/m.thumb.jpg"), ownerId: 77 },
      ]
    );
    // Still in storage: the thumbnail (its main blob went), and both blobs of the skipped photo.
    assert.deepEqual(deleted, [mediaUrl("1/capture/c1/b.jpg")]);
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 2, blobsRemaining: 3 });
    assert.ok(db.assets.has(102), "a photo with a blob left keeps its row for the sweep");
  });

  it("counts a blob that two rows share once", async () => {
    const shared = mediaUrl("1/nail/a.jpg");
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: async () => {
          throw new Error("storage down");
        },
      },
      USER,
      [
        { imageId: "101", storageUrl: shared, thumbUrl: null, ownerId: USER },
        { imageId: "102", storageUrl: mediaUrl("1/capture/c1/b.jpg"), thumbUrl: shared, ownerId: USER },
      ]
    );
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 2, blobsRemaining: 2 });
  });
});

describe("lib/blob-storage — withoutStorageResponseBody", () => {
  const { withoutStorageResponseBody } = realBlobStorage;

  it("withoutStorageResponseBody cuts a message at the response body and keeps the rest", () => {
    const cut = (message) => withoutStorageResponseBody(new Error(message)).message;
    assert.equal(cut("Blob delete failed: 403 Forbidden <?xml version=\"1.0\"?><Error>/c/7/a.jpg</Error>"), "Blob delete failed: 403 Forbidden");
    assert.equal(cut("Blob delete failed: 500 Server Error \uFEFF<?xml?>"), "Blob delete failed: 500 Server Error");
    assert.equal(cut('Blob delete failed: 400 {"error":"7/a.jpg"}'), "Blob delete failed: 400");
    assert.equal(cut("AZURE_STORAGE_CONNECTION is required for blob deletes"), "AZURE_STORAGE_CONNECTION is required for blob deletes");
    assert.equal(cut("<Error/>"), "Storage request failed");
    assert.equal(withoutStorageResponseBody("plain string").message, "plain string");
  });
});
