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
const FRAME_OWNER = 5; // a regular user whose frames sit in another admin's bottle-eval sample

const lib = require("../dist/lib/account-deletion");
const sweepLib = require("../dist/lib/orphan-media-sweep");

// ---------------------------------------------------------------------------
// Fake DB
// ---------------------------------------------------------------------------
const USER_TABLES = lib.USER_OWNED_DELETES.map((step) => step.table);
let db;
let failAccountDelete = false;
let failMediaRowDelete = false;
let failLiveOwnerCheck = false;
let failFolderRowQuery = false;

function resetDb() {
  failAccountDelete = false;
  failMediaRowDelete = false;
  failLiveOwnerCheck = false;
  failFolderRowQuery = false;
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
    const user = db.users.get(Number(params[0]));
    return { rows: user ? [{ role: user.role }] : [] };
  }
  if (text === lib.OWNS_BOTTLE_EVAL_SQL) {
    const caller = Number(params[0]);
    const ownsFrames = [...db.evalFrameImages].some((imageId) => db.assets.get(imageId)?.ownerId === caller);
    return { rows: [{ ownsEvalSamples: db.evalSampleOwners.includes(caller) || ownsFrames }] };
  }
  if (text === lib.SELECT_USER_MEDIA_SQL) {
    // The user's own rows, plus rows of an account that no longer exists which only the user's
    // rows point at (`referencedBy`: what an admin merge leaves behind). Never a row that a
    // swatch, a bottle-eval frame or another user's submission points at (`keptByOthers`).
    const caller = Number(params[0]);
    const rows = [...db.assets]
      .filter(([, asset]) => asset.ownerId === caller || (!db.users.has(asset.ownerId) && asset.referencedBy === caller))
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
  if (text === sweepLib.SELECT_FOLDER_ASSET_URLS_SQL) {
    if (failFolderRowQuery) throw new Error("simulated folder row query failure");
    // `%/nail-photos/<ownerId>/%`
    const needle = String(params[0]).replace(/^%|%$/g, "").toLowerCase();
    const inFolder = (url) => typeof url === "string" && url.toLowerCase().includes(needle);
    const rows = [...db.assets.values()]
      .filter((asset) => inFolder(asset.storageUrl) || inFolder(asset.thumbUrl))
      .map((asset) => ({ storageUrl: asset.storageUrl, thumbUrl: asset.thumbUrl }));
    return { rows };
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
  storage = { deletes: [], listed: [], uploads: [], blobs: new Set(), failDelete: new Set(), failList: false, failUpload: false };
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
  uploadBytesToBlob: async (params) => {
    // The marker is stored while the account still exists: before the last delete of the transaction.
    storage.uploads.push({ ...params, bytes: params.bytes.toString(), accountExisted: db.users.has(USER) });
    if (storage.failUpload) {
      throw new Error(`Blob upload failed for '${params.containerName}/${params.blobName}': 503 <?xml version="1.0"?><Error>busy</Error>`);
    }
    const url = mediaUrl(params.blobName);
    storage.blobs.add(url);
    return url;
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

function fakeContext(overrides = {}) {
  return { log() {}, warn() {}, error() {}, invocationId: "test-invocation", ...overrides };
}

function call(options, contextOverrides) {
  return registeredRoutes["account-delete"].handler(fakeRequest(options), fakeContext(contextOverrides));
}

const CONFIRM = { confirm: ACCOUNT_DELETE_CONFIRMATION };
const OTHER_BLOB = mediaUrl("2/nail/z.jpg");
const FRAME_BLOB = mediaUrl("5/bottle-eval/9/f.jpg");
const MARKER = mediaUrl(`deleted-accounts/${USER}`);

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
    storage.blobs.add(mediaUrl("1/nail/upload-without-row.jpg")); // a blob no image_asset row points at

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
    assert.deepEqual([...storage.blobs].sort(), [OTHER_BLOB, FRAME_BLOB].sort(), "only other users' blobs remain");
    for (const url of storage.deletes) {
      assert.ok(
        url === MARKER || new URL(url).pathname.startsWith("/nail-photos/1/"),
        `deleted outside the caller's folder: ${url}`
      );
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
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 303, 601]);
    assert.deepEqual([...storage.blobs].sort(), [OTHER_BLOB, FRAME_BLOB, mediaUrl("88/nail/o.jpg")].sort());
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
    assert.equal(res.jsonBody.code, "delete_failed", "tells a client that nothing was deleted");
    assertNothingDeleted(); // rolled back, and no blob was touched
    assert.deepEqual(storage.listed, []);
    assert.deepEqual(cache.polishInvalidations, []);
  });

  it("stores a deletion marker before the account row goes, and removes it once the folder is clean", async () => {
    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(storage.uploads.length, 1);
    const [upload] = storage.uploads;
    assert.equal(upload.containerName, "nail-photos");
    assert.equal(upload.blobName, `deleted-accounts/${USER}`);
    assert.equal(upload.accountExisted, true, "stored inside the transaction, before the account row is deleted");
    assert.ok(!storage.blobs.has(MARKER), "removed: nothing is left for the sweep to finish");
    assert.equal(storage.deletes[storage.deletes.length - 1], MARKER, "and it is the last thing to go");
  });

  it("deletes nothing when the marker cannot be stored, and keeps the user id out of the error", async () => {
    storage.failUpload = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 500);
    assert.equal(res.jsonBody.code, "delete_failed");
    assertNothingDeleted();
    assert.deepEqual(storage.deletes, []);
    const text = JSON.stringify([res.jsonBody, telemetry.exceptions.map((e) => e.error.message)]);
    assert.equal(text.includes("deleted-accounts"), false, text);
    assert.equal(text.includes("<Error>"), false, text);
  });

  it("leaves the marker when the transaction fails after it was stored: the account still exists, so the sweep ignores it", async () => {
    failAccountDelete = true;
    assert.equal((await call({ body: CONFIRM })).status, 500);
    assertNothingDeleted();
    assert.ok(storage.blobs.has(MARKER));
    assert.ok(db.users.has(USER));
  });

  it("stores no marker for a refused account or without a storage account", async () => {
    assert.equal((await call({ userId: ADMIN, body: CONFIRM })).status, 403);
    delete process.env.AZURE_STORAGE_CONNECTION;
    assert.equal((await call({ body: CONFIRM })).status, 200);
    assert.deepEqual(storage.uploads, []);
  });

  it("keeps the marker while a blob with no row could not be deleted, or the folder could not be read", async () => {
    storage.blobs.add(mediaUrl("1/nail/no-row.jpg"));
    storage.failDelete.add(mediaUrl("1/nail/no-row.jpg"));
    const res = await call({ body: CONFIRM });
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 1);
    assert.ok(storage.blobs.has(MARKER), "the sweep's marker pass retries the folder");

    resetDb();
    resetStorage();
    storage.failList = true;
    assert.equal((await call({ body: CONFIRM })).status, 200);
    assert.ok(storage.blobs.has(MARKER));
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

  it("still answers 200 when the folder cannot be listed or the media rows cannot be removed", async () => {
    storage.failList = true;
    failMediaRowDelete = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0, "every known blob was deleted");
    assert.ok(!db.users.has(USER));
    // Blobs gone, rows left: the sweep deletes a row whose blob is already missing. The marker
    // stays, because the folder could not be read: a blob with no row may still be in it.
    assert.deepEqual([...storage.blobs].sort(), [OTHER_BLOB, FRAME_BLOB, MARKER].sort());
    assert.deepEqual([...db.assets.keys()].sort(), [101, 102, 201, 202, 601]);
    assert.equal(telemetry.events.find((e) => e.name === "account.deleted").properties.blobListFailed, true);
  });

  it("keeps a blob whose row is kept, in the caller's folder and in a merged account's", async () => {
    const MERGED = 77;
    // The merged account's photo that the caller's rows point at goes; its bottle-eval frame in
    // another admin's sample and a photo a swatch points at stay, rows and blobs.
    db.assets.set(301, { ownerId: MERGED, storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, referencedBy: USER });
    db.assets.set(310, { ownerId: MERGED, storageUrl: mediaUrl("77/bottle-eval/5/g.jpg"), thumbUrl: null });
    db.evalFrameImages.add(310);
    db.assets.set(311, { ownerId: USER, storageUrl: mediaUrl("1/nail/swatched.jpg"), thumbUrl: null, keptByOthers: true });
    for (const name of ["77/nail/m.jpg", "77/bottle-eval/5/g.jpg", "77/nail/no-row.jpg", "1/nail/swatched.jpg", "1/nail/no-row.jpg"]) {
      storage.blobs.add(mediaUrl(name));
    }

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.mediaPending, 0);
    assert.deepEqual([...db.assets.keys()].sort(), [201, 202, 310, 311, 601]);
    assert.deepEqual(
      [...storage.blobs].sort(),
      [OTHER_BLOB, FRAME_BLOB, mediaUrl("77/bottle-eval/5/g.jpg"), mediaUrl("1/nail/swatched.jpg")].sort(),
      "a blob is only ever deleted through its row, or when it has no row"
    );
    assert.equal(telemetry.events.find((e) => e.name === "account.deleted").properties.strayBlobsDeleted, 2);
  });

  it("deletes nothing from a folder whose rows cannot be read", async () => {
    storage.blobs.add(mediaUrl("1/nail/no-row.jpg"));
    failFolderRowQuery = true;

    const res = await call({ body: CONFIRM });

    assert.equal(res.status, 200);
    assert.ok(storage.blobs.has(mediaUrl("1/nail/no-row.jpg")), "without the rows, no blob can be called rowless");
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
    assert.equal((lib.SELECT_USER_MEDIA_SQL.match(/user_id <> \$1/g) || []).length, 4, "and of nobody else, nor another user's submission");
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

  it("runs beforeAccountDelete after the user's rows are deleted and before the account row, and rolls back when it throws", async () => {
    const seen = [];
    const inventoryOf = () => db.rows.user_inventory_item.filter((r) => r.userId === USER).length;
    const inventoryBefore = inventoryOf();
    assert.ok(inventoryBefore > 0);
    await fakeTransaction((client) =>
      lib.deleteAccountRows(client, USER, {
        beforeAccountDelete: async () => {
          seen.push({ account: db.users.has(USER), inventory: inventoryOf() });
        },
      })
    );
    assert.deepEqual(seen, [{ account: true, inventory: 0 }]);
    assert.ok(!db.users.has(USER));

    resetDb();
    await assert.rejects(
      () =>
        fakeTransaction((client) =>
          lib.deleteAccountRows(client, USER, {
            beforeAccountDelete: async () => {
              throw new Error("marker refused");
            },
          })
        ),
      /marker refused/
    );
    assert.ok(db.users.has(USER));
    assert.equal(inventoryOf(), inventoryBefore, "rolled back");

    resetDb();
    let called = false;
    const refused = await fakeTransaction((client) =>
      lib.deleteAccountRows(client, ADMIN, { beforeAccountDelete: async () => void (called = true) })
    );
    assert.equal(refused.status, "refused");
    assert.equal(called, false, "never for a refused account");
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

describe("lib/account-deletion — blobsRemaining counts each blob still in storage once", () => {
  const failing = (...urls) => {
    const set = new Set(urls);
    return async (url) => {
      if (set.has(url)) throw new Error("storage down");
      return true;
    };
  };

  it("keeps a failure in one folder when another folder cannot be listed", async () => {
    db.users.delete(USER);
    db.assets.set(301, { ownerId: 77, storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, referencedBy: USER });
    const stray = mediaUrl("77/nail/no-row.jpg");
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: failing(stray),
        listBlobs: async (prefix) => {
          if (prefix === "1/") throw new Error("list failed");
          return [{ name: "77/nail/no-row.jpg", url: stray }];
        },
      },
      USER,
      [
        { imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null, ownerId: USER },
        { imageId: "301", storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: null, ownerId: 77 },
      ]
    );
    assert.deepEqual(result, { assetsDeleted: 2, assetsFailed: 0, strayBlobsDeleted: 0, blobsRemaining: 1, listFailed: true });
  });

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
        listBlobs: async () => [{ name: "1/capture/c1/b.thumb.jpg", url: thumb }],
      },
      USER,
      [
        { imageId: "102", storageUrl: mediaUrl("1/capture/c1/b.jpg"), thumbUrl: thumb, ownerId: USER },
        { imageId: "301", storageUrl: mediaUrl("77/nail/m.jpg"), thumbUrl: mediaUrl("77/nail/m.thumb.jpg"), ownerId: 77 },
      ]
    );
    // Still in storage: the thumbnail (its main blob went), and both blobs of the skipped photo.
    assert.deepEqual(deleted, [mediaUrl("1/capture/c1/b.jpg")]);
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 2, strayBlobsDeleted: 0, blobsRemaining: 3, listFailed: false });
    assert.ok(db.assets.has(102), "a photo with a blob left keeps its row for the sweep");
  });

  it("counts a blob that fails as a photo and is seen again in the folder once", async () => {
    const result = await lib.deleteUserMedia(
      {
        query: fakeQuery,
        deleteBlob: failing(mediaUrl("1/nail/a.jpg"), mediaUrl("1/nail/no-row.jpg")),
        listBlobs: async () => [
          { name: "1/nail/a.jpg", url: mediaUrl("1/nail/a.jpg") },
          { name: "1/nail/no-row.jpg", url: mediaUrl("1/nail/no-row.jpg") },
        ],
      },
      USER,
      [{ imageId: "101", storageUrl: mediaUrl("1/nail/a.jpg"), thumbUrl: null, ownerId: USER }]
    );
    assert.deepEqual(result, { assetsDeleted: 0, assetsFailed: 1, strayBlobsDeleted: 0, blobsRemaining: 2, listFailed: false });
  });
});

describe("lib/blob-storage — listUserMediaBlobs", () => {
  const { parseBlobListPage, listUserMediaBlobs, withoutStorageResponseBody } = realBlobStorage;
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

  it("keeps the storage response body, which echoes the folder, out of a list error", async () => {
    transport.fetch = async () =>
      new Response("<Error><Code>AuthenticationFailed</Code><AuthenticationErrorDetail>prefix:7/</AuthenticationErrorDetail></Error>", {
        status: 403,
        headers: { "x-ms-error-code": "AuthenticationFailed" },
      });
    await assert.rejects(
      () => listUserMediaBlobs("7/"),
      (error) => {
        assert.equal(error.message, "Blob list failed for a 'nail-photos' folder: 403 AuthenticationFailed");
        return true;
      }
    );
  });

  it("withoutStorageResponseBody cuts a message at the response body and keeps the rest", () => {
    const cut = (message) => withoutStorageResponseBody(new Error(message)).message;
    assert.equal(cut("Blob delete failed: 403 Forbidden <?xml version=\"1.0\"?><Error>/c/7/a.jpg</Error>"), "Blob delete failed: 403 Forbidden");
    assert.equal(cut("Blob delete failed: 500 Server Error \uFEFF<?xml?>"), "Blob delete failed: 500 Server Error");
    assert.equal(cut('Blob delete failed: 400 {"error":"7/a.jpg"}'), "Blob delete failed: 400");
    assert.equal(cut("AZURE_STORAGE_CONNECTION is required for blob deletes"), "AZURE_STORAGE_CONNECTION is required for blob deletes");
    assert.equal(cut("<Error/>"), "Storage request failed");
    assert.equal(withoutStorageResponseBody("plain string").message, "plain string");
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
