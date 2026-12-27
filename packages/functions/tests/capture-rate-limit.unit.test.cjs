/**
 * Per-user cap on capture frames (#568): more than CAPTURE_FRAMES_PER_HOUR frames from one user in
 * a rolling hour gets 429 with Retry-After.
 *
 * - `lib/capture-rate-limit`: the setting, under / at / over the limit, the window rolling over,
 *   per-user counting, the admin exemption and the 429 response.
 * - `POST /api/capture/{captureId}/frame`: the handler takes a slot before any image work,
 *   refuses with 429, reports `capture.rate_limited` with the user id only, lets an admin
 *   through, and keeps counting when the frame row is never written or is deleted later.
 * - Failing open: when the reservation cannot be made the frame is still accepted, the fault is
 *   reported, and this instance's token bucket refuses once the caller is over the limit.
 * - The `capture-frame-sweep` timer removes ledger rows older than a day.
 *
 * Runs without a database: the ledger (`capture_frame_attempt`) is an in-memory list and the
 * fake answers the reserving statement the way Postgres does (drop the caller's rows that left
 * the window, look at their newest `limit` rows, insert when there are fewer). That requests
 * arriving together cannot pass the limit rests on the advisory lock, which a fake cannot show:
 * here it is only checked that the lock is taken first, in the same transaction, for the caller.
 */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

const HOUR_MS = 3600 * 1000;
const MINUTE_MS = 60 * 1000;

const USER = 1;
const OTHER = 2;
const ADMIN = 3;
const USERS = {
  [USER]: { user_id: USER, external_id: "ext-user", email: "user@test.dev", role: "user" },
  [OTHER]: { user_id: OTHER, external_id: "ext-other", email: "other@test.dev", role: "user" },
  [ADMIN]: { user_id: ADMIN, external_id: "ext-admin", email: "admin@test.dev", role: "admin" },
};
const CAPTURE_IDS = {
  [USER]: "11111111-1111-4111-8111-111111111111",
  [OTHER]: "22222222-2222-4222-8222-222222222222",
  [ADMIN]: "33333333-3333-4333-8333-333333333333",
};
const OTHERS_IMAGE_ID = 555;
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** capture_frame_attempt rows: who took a slot and when (epoch ms). */
let ledger;
/** capture_frame rows the handler wrote (owner user id). */
let frameRows;
/** One entry per transaction: the statements it ran, in order. */
let transactions;
let sqlCalls;
let events;
let exceptions;
let metrics;
let imageWork;
let failFrameInsert;
/** When set, every transaction that reaches the cap's statements rejects with this (a missing table, a saturated pool). */
let ledgerFault;
/** Called when the caller's advisory lock is granted (a test moves the clock here: the wait for the lock). */
let onLockGranted;
/** When set, the sweep's prune statement rejects with this. */
let pruneFault;

const limiter = require("../dist/lib/capture-rate-limit");
const { LOCK_SCAN_OWNER_SQL } = require("../dist/lib/capture-session");

/** What Postgres does for RESERVE_CAPTURE_FRAME_SQL over `ledger`. */
function answerReservation(params) {
  const [userId, since, nowIso, limit] = params;
  assert.equal(typeof userId, "number");
  assert.ok(Number.isInteger(limit) && limit >= 1, "limit is a whole number");
  const sinceMs = Date.parse(since);
  const nowMs = Date.parse(nowIso);
  assert.ok(Number.isFinite(sinceMs) && Number.isFinite(nowMs), "window start and now are ISO timestamps");
  assert.equal(nowMs - sinceMs, HOUR_MS, "the window is one hour");
  ledger = ledger.filter((row) => !(row.userId === userId && row.at <= sinceMs)); // pruned
  const recent = ledger
    .filter((row) => row.userId === userId && row.at > sinceMs)
    .map((row) => row.at)
    .sort((a, b) => b - a)
    .slice(0, limit);
  const reserved = recent.length < limit ? 1 : 0;
  if (reserved) ledger.push({ userId, at: nowMs });
  return { rows: [{ reserved, oldestCountedMs: recent.length ? Math.min(...recent) : null }], rowCount: 1 };
}

async function fakeQuery(sql, params = []) {
  const text = String(sql);
  sqlCalls.push({ sql: text, params });
  const norm = text.replace(/\s+/g, " ");
  if (text === limiter.PRUNE_CAPTURE_FRAME_ATTEMPTS_SQL) {
    if (pruneFault) throw pruneFault;
    const before = ledger.length;
    ledger = ledger.filter((row) => row.at >= Date.now() - 24 * HOUR_MS);
    return { rows: [], rowCount: before - ledger.length };
  }
  if (/FROM app_user/i.test(norm) && /WHERE user_id = \$1/i.test(norm)) {
    const user = USERS[Number(params[0])];
    return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
  }
  if (/FROM capture_session/i.test(norm) && /^\s*SELECT/i.test(text)) {
    const owner = Number(params[1]);
    if (params[0] !== CAPTURE_IDS[owner]) return { rows: [], rowCount: 0 };
    return {
      rows: [{ id: 700 + owner, captureId: params[0], status: "processing", topConfidence: null, acceptedEntityType: null, acceptedEntityId: null, metadata: {} }],
      rowCount: 1,
    };
  }
  // Image ownership check: nobody in this file owns OTHERS_IMAGE_ID.
  if (/FROM image_asset/i.test(norm) && /^\s*SELECT/i.test(text)) return { rows: [], rowCount: 0 };
  if (/INSERT INTO image_asset/i.test(norm)) return { rows: [{ imageId: "9001" }], rowCount: 1 };
  if (/INSERT INTO capture_frame \(/i.test(norm)) {
    if (failFrameInsert) throw new Error("invalid input syntax for type json");
    frameRows.push({ userId: Number(params[0]) - 700 });
    return { rows: [{ frameId: String(frameRows.length) }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

/** `transaction` of lib/db: the cap's own statements go to the ledger, the rest to `fakeQuery`. */
async function fakeTransaction(callback) {
  const tx = { statements: [], lockedUserId: null };
  transactions.push(tx);
  return callback({
    query: async (sql, params = []) => {
      const text = String(sql);
      if (text === limiter.CAPTURE_FRAME_LOCK_TIMEOUT_SQL) {
        tx.statements.push("timeout");
        if (ledgerFault) throw ledgerFault;
        return { rows: [], rowCount: 0 };
      }
      if (text === limiter.CAPTURE_FRAME_LOCK_SQL) {
        assert.deepEqual(tx.statements, ["timeout"], "the lock wait is bounded before the lock is asked for");
        tx.statements.push("lock");
        assert.equal(params[0], limiter.CAPTURE_FRAME_LOCK_NAMESPACE);
        tx.lockedUserId = params[1];
        if (onLockGranted) onLockGranted();
        return { rows: [], rowCount: 1 };
      }
      if (text === LOCK_SCAN_OWNER_SQL && tx.statements.includes("timeout")) {
        tx.statements.push("user");
        return { rows: [], rowCount: 1 };
      }
      if (text === limiter.RESERVE_CAPTURE_FRAME_SQL) {
        tx.statements.push("reserve");
        assert.equal(tx.lockedUserId, params[0], "the caller's lock is held before the ledger is read");
        return answerReservation(params);
      }
      tx.statements.push("other");
      return fakeQuery(sql, params);
    },
  });
}

const capTransactions = () => transactions.filter((tx) => tx.statements.includes("timeout"));
const slotsOf = (userId) => ledger.filter((row) => row.userId === userId).length;

// ---------------------------------------------------------------------------
// Module mocking (as the other capture handler tests do)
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
  app: { http: (name, opts) => { registeredRoutes[name] = opts; }, storageQueue: () => {}, timer: () => {} },
  output: { storageQueue: (opts) => ({ __type: "storageQueue", ...opts }) },
});
registerMock("jose", {
  errors: { JOSEError: class JOSEError extends Error {} },
  createRemoteJWKSet: () => {},
  jwtVerify: async () => { throw new Error("unused"); },
});
const dbMock = {
  query: (sql, params) => fakeQuery(sql, params),
  transaction: (callback) => fakeTransaction(callback),
  getPool: () => ({}),
  closePool: async () => {},
};
registerMock(path.resolve(__dirname, "../dist/lib/db.js"), dbMock);
registerMock("../lib/db", dbMock);
registerMock("./db", dbMock);
const telemetryMock = {
  trackEvent: (name, properties) => events.push({ name, properties }),
  trackMetric: (name, value) => metrics.push({ name, value }),
  trackException: (error, properties) => exceptions.push({ error, properties }),
};
registerMock("../lib/telemetry", telemetryMock);
registerMock("./telemetry", telemetryMock);
registerMock("../lib/ocr", { extractTextFromImage: async () => null });
registerMock("../lib/ocr-parser", { parseLabelText: async () => null });
const blobStorageMock = {
  checkStorageImageUrl: () => "not allowed",
  validateImageUpload: (contentType) => String(contentType || "").split(";")[0].trim().toLowerCase(),
};
let onImageWork = null;
registerMock("../lib/blob-storage", blobStorageMock);
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

// Count every photo the handler decodes.
const captureImage = require("../dist/lib/capture-image");
const realReencode = captureImage.reencodeCapturePhoto;
captureImage.reencodeCapturePhoto = async (bytes) => {
  imageWork += 1;
  if (onImageWork) onImageWork();
  return realReencode(bytes);
};
require("../dist/functions/capture");
const sweepTimer = require("../dist/functions/capture-frame-sweep");

function reset() {
  ledger = [];
  frameRows = [];
  transactions = [];
  sqlCalls = [];
  events = [];
  exceptions = [];
  metrics = [];
  imageWork = 0;
  failFrameInsert = false;
  ledgerFault = null;
  onLockGranted = null;
  pruneFault = null;
  onImageWork = null;
  limiter.resetCaptureFrameFallbackLimiter();
}
reset();

/** `count` slots taken by `userId`, one a minute, the newest `newestAgoMs` before `now`. */
function seedSlots(userId, count, now, newestAgoMs = MINUTE_MS) {
  for (let i = 0; i < count; i += 1) ledger.push({ userId, at: now - newestAgoMs - i * MINUTE_MS });
}

// ---------------------------------------------------------------------------
// lib/capture-rate-limit
// ---------------------------------------------------------------------------

describe("CAPTURE_FRAMES_PER_HOUR", () => {
  it("defaults to 300 with the variable unset, empty or invalid", () => {
    assert.equal(limiter.DEFAULT_CAPTURE_FRAMES_PER_HOUR, 300);
    assert.equal(limiter.captureFramesPerHour({}), 300);
    for (const value of ["", "  ", "abc", "-5", "12.5", "1e3", "300 frames", "100001", "99999999999999999999"]) {
      assert.equal(limiter.captureFramesPerHour({ CAPTURE_FRAMES_PER_HOUR: value }), 300, `"${value}" gives the default`);
    }
  });

  it("reads a whole number, and 0 turns the cap off", () => {
    assert.equal(limiter.captureFramesPerHour({ CAPTURE_FRAMES_PER_HOUR: "500" }), 500);
    assert.equal(limiter.captureFramesPerHour({ CAPTURE_FRAMES_PER_HOUR: " 45 " }), 45);
    assert.equal(limiter.captureFramesPerHour({ CAPTURE_FRAMES_PER_HOUR: "100000" }), 100000);
    assert.equal(limiter.captureFramesPerHour({ CAPTURE_FRAMES_PER_HOUR: "0" }), 0);
  });
});

describe("the reserving statement", () => {
  const sql = limiter.RESERVE_CAPTURE_FRAME_SQL.replace(/\s+/g, " ");

  it("reads and writes only the caller's ledger rows", () => {
    assert.match(sql, /DELETE FROM capture_frame_attempt WHERE user_id = \$1 AND created_at <= \$2::timestamptz/);
    assert.match(sql, /FROM capture_frame_attempt WHERE user_id = \$1 AND created_at > \$2::timestamptz ORDER BY created_at DESC LIMIT \$4/);
    assert.match(sql, /INSERT INTO capture_frame_attempt \(user_id, created_at\) SELECT \$1, \$3::timestamptz WHERE \(SELECT count\(\*\) FROM recent\) < \$4/);
    assert.equal((sql.match(/user_id = \$1/g) || []).length, 2, "both reads are scoped to $1");
  });

  it("counts nothing a user can delete: no capture_frame, capture_session or image_asset", () => {
    assert.doesNotMatch(sql.replace(/capture_frame_attempt/g, ""), /capture_frame|capture_session|image_asset/);
  });

  it("the lock is a statement of its own, keyed on the namespace and the user", () => {
    assert.match(limiter.CAPTURE_FRAME_LOCK_SQL, /^SELECT pg_advisory_xact_lock\(\$1::int, \(\$2::bigint % 2147483647\)::int\)$/);
    assert.equal(limiter.CAPTURE_FRAME_LOCK_NAMESPACE, 568001);
  });

  it("the wait for the lock is bounded, for this transaction only", () => {
    assert.equal(limiter.CAPTURE_FRAME_LOCK_TIMEOUT_SQL, "SET LOCAL lock_timeout = '2s'");
  });
});

describe("reserveCaptureFrame", () => {
  const NOW = Date.parse("2026-12-23T12:00:00.000Z");
  const env = { CAPTURE_FRAMES_PER_HOUR: "5" };
  const reserve = (caller, overrides = {}) =>
    limiter.reserveCaptureFrame(caller, { transaction: fakeTransaction, now: () => NOW, env, ...overrides });

  beforeEach(reset);

  it("under the limit: allowed, and a slot is taken under the caller's lock in one transaction", async () => {
    seedSlots(USER, 3, NOW);
    const decision = await reserve({ userId: USER, role: "user" });
    assert.deepEqual(decision, { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0, source: "ledger" });
    assert.equal(slotsOf(USER), 4);
    assert.ok(ledger.some((row) => row.userId === USER && row.at === NOW), "the slot is stamped with now");
    assert.equal(transactions.length, 1);
    assert.deepEqual(transactions[0].statements, ["timeout", "lock", "user", "reserve"]);
    assert.equal(transactions[0].lockedUserId, USER);
  });

  it("at the limit: the frame that reaches the limit is still accepted, the next is not", async () => {
    seedSlots(USER, 4, NOW);
    assert.equal((await reserve({ userId: USER, role: "user" })).allowed, true, "the 5th of 5 is allowed");
    assert.equal(slotsOf(USER), 5);
    assert.equal((await reserve({ userId: USER, role: "user" })).allowed, false, "the 6th is refused");
  });

  it("over the limit: refused, and Retry-After is when the oldest counted slot leaves the window", async () => {
    // 5 slots, 1 to 5 minutes old. The 5th newest is 5 minutes old and leaves the window in 55.
    seedSlots(USER, 5, NOW);
    const decision = await reserve({ userId: USER, role: "user" });
    assert.deepEqual(decision, { allowed: false, limit: 5, windowSeconds: 3600, retryAfterSeconds: 55 * 60, source: "ledger" });
  });

  it("a refused attempt takes no slot, so retrying while limited does not extend the wait", async () => {
    seedSlots(USER, 5, NOW);
    for (let i = 0; i < 10; i += 1) assert.equal((await reserve({ userId: USER, role: "user" })).allowed, false);
    assert.equal(slotsOf(USER), 5);
    const tenMinutesOn = await reserve({ userId: USER, role: "user" }, { now: () => NOW + 10 * MINUTE_MS });
    assert.equal(tenMinutesOn.retryAfterSeconds, 45 * 60);
  });

  it("well over the limit (the setting was lowered): waits for the slot that frees one", async () => {
    // 8 slots 1 to 8 minutes old with a limit of 5: one is free once only 4 remain, which is
    // when the 5th newest (5 minutes old) leaves, not when the oldest does.
    seedSlots(USER, 8, NOW);
    const decision = await reserve({ userId: USER, role: "user" });
    assert.equal(decision.allowed, false);
    assert.equal(decision.retryAfterSeconds, 55 * 60);
  });

  it("the window rolls over: slots older than an hour no longer count and are dropped", async () => {
    seedSlots(USER, 5, NOW);
    assert.equal((await reserve({ userId: USER, role: "user" })).allowed, false);

    // 54 minutes on, every slot is still inside the hour; the oldest has 1 minute left.
    const later = NOW + 54 * MINUTE_MS;
    const stillLimited = await reserve({ userId: USER, role: "user" }, { now: () => later });
    assert.equal(stillLimited.allowed, false);
    assert.equal(stillLimited.retryAfterSeconds, 60);

    // Just past the moment Retry-After named: one slot is free, so one frame is accepted.
    const freed = NOW + 55 * MINUTE_MS + 1000;
    assert.equal((await reserve({ userId: USER, role: "user" }, { now: () => freed })).allowed, true);
    assert.equal(slotsOf(USER), 5, "the slot that left the window was dropped, the new one added");
    // That frame fills the slot again; the next wait is for the slot that was 4 minutes old.
    const again = await reserve({ userId: USER, role: "user" }, { now: () => freed });
    assert.equal(again.allowed, false);
    assert.equal(again.retryAfterSeconds, 59);

    // More than an hour after the last frame: nothing counts, and the ledger holds one row.
    assert.equal((await reserve({ userId: USER, role: "user" }, { now: () => freed + HOUR_MS + 1 })).allowed, true);
    assert.equal(slotsOf(USER), 1);
  });

  it("the clock is read once the lock is held: a request that waited is judged when it runs", async () => {
    // Limit 1. The earlier slot is 59 min 59 s old when the request arrives, and the request
    // then waits two seconds for the caller's lock, by which time that slot has left the window.
    const one = { CAPTURE_FRAMES_PER_HOUR: "1" };
    ledger.push({ userId: USER, at: NOW - HOUR_MS + 1000 });
    let clock = NOW;
    onLockGranted = () => { clock += 2000; };
    const waited = await reserve({ userId: USER, role: "user" }, { env: one, now: () => clock });
    assert.equal(waited.allowed, true);
    assert.deepEqual(ledger, [{ userId: USER, at: NOW + 2000 }], "the old slot is dropped and the new one stamped with the later time");

    // And the wait a refused request is told runs from the moment it got the lock.
    const refused = await reserve({ userId: USER, role: "user" }, { env: one, now: () => clock });
    assert.equal(refused.allowed, false);
    assert.equal(refused.retryAfterSeconds, 3598, "an hour less the two seconds spent waiting for this lock");
  });

  it("a slot exactly an hour old is outside the window", async () => {
    seedSlots(USER, 5, NOW, 56 * MINUTE_MS); // 56 to 60 minutes old
    assert.equal((await reserve({ userId: USER, role: "user" })).allowed, true);
  });

  it("counts per user id: another user's slots never limit the caller, and are never dropped by them", async () => {
    seedSlots(OTHER, 50, NOW, 30 * MINUTE_MS); // 30 to 79 minutes old: some outside the window
    seedSlots(USER, 2, NOW);
    assert.equal((await reserve({ userId: USER, role: "user" })).allowed, true);
    assert.equal(slotsOf(OTHER), 50, "the caller's reservation prunes only the caller's rows");
    assert.equal((await reserve({ userId: OTHER, role: "user" })).allowed, false);
  });

  it("an admin is exempt: no transaction, no slot", async () => {
    seedSlots(ADMIN, 500, NOW, 1000);
    const decision = await reserve({ userId: ADMIN, role: "admin" });
    assert.deepEqual(decision, { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0, exempt: "admin" });
    assert.equal(transactions.length, 0);
    assert.equal(slotsOf(ADMIN), 500);
  });

  it("a caller with no known role is limited like any user", async () => {
    seedSlots(USER, 5, NOW);
    assert.equal((await reserve({ userId: USER })).allowed, false);
    assert.equal((await reserve({ userId: USER, role: null })).allowed, false);
    assert.equal((await reserve({ userId: USER, role: "Admin " })).allowed, false, "only the exact role is exempt");
  });

  it("0 turns the cap off: no transaction, no slot", async () => {
    seedSlots(USER, 500, NOW, 1000);
    const decision = await reserve({ userId: USER, role: "user" }, { env: { CAPTURE_FRAMES_PER_HOUR: "0" } });
    assert.equal(decision.allowed, true);
    assert.equal(decision.exempt, "off");
    assert.equal(transactions.length, 0);
  });

  it("uses the default of 300 when the variable is unset", async () => {
    for (let i = 0; i < 299; i += 1) ledger.push({ userId: USER, at: NOW - 1000 - i * 1000 }); // one a second
    assert.equal((await reserve({ userId: USER, role: "user" }, { env: {} })).allowed, true);
    const decision = await reserve({ userId: USER, role: "user" }, { env: {} });
    assert.equal(decision.allowed, false);
    assert.equal(decision.limit, 300);
  });

  it("a failed or unreadable reservation is thrown, never read as allowed", async () => {
    const failing = async () => { throw new Error("connection refused"); };
    await assert.rejects(reserve({ userId: USER, role: "user" }, { transaction: failing }), /connection refused/);
    for (const rows of [[], [{}], [{ reserved: 2, oldestCountedMs: NOW }], [{ reserved: 0, oldestCountedMs: null }], [{ reserved: "x" }]]) {
      const odd = (callback) => callback({ query: async () => ({ rows, rowCount: rows.length }) });
      await assert.rejects(reserve({ userId: USER, role: "user" }, { transaction: odd }), /unreadable answer/, JSON.stringify(rows));
    }
  });
});

describe("reserveCaptureFrameFailOpen", () => {
  const NOW = Date.parse("2026-12-23T12:00:00.000Z");
  const env = { CAPTURE_FRAMES_PER_HOUR: "5" };
  let reported;
  const failOpen = (caller, overrides = {}) =>
    limiter.reserveCaptureFrameFailOpen(caller, {
      transaction: fakeTransaction,
      now: () => NOW,
      env,
      onError: (error) => reported.push(error),
      ...overrides,
    });

  beforeEach(() => {
    reset();
    reported = [];
  });

  it("is the ledger's answer while the ledger works", async () => {
    seedSlots(USER, 4, NOW);
    assert.deepEqual(await failOpen({ userId: USER, role: "user" }), { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0, source: "ledger" });
    const refused = await failOpen({ userId: USER, role: "user" });
    assert.equal(refused.allowed, false);
    assert.equal(refused.source, "ledger");
    assert.equal(reported.length, 0);
  });

  it("a reservation that throws is reported and the frame is allowed", async () => {
    ledgerFault = new Error('relation "capture_frame_attempt" does not exist');
    const decision = await failOpen({ userId: USER, role: "user" });
    assert.deepEqual(decision, { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0, source: "fallback" });
    assert.deepEqual(reported, [ledgerFault]);
    assert.equal(slotsOf(USER), 0);
  });

  it("a pool that cannot give a connection, a lock timeout and an unreadable answer all fail open", async () => {
    const faults = [
      async () => { throw new Error("timeout exceeded when trying to connect"); },
      (callback) => callback({ query: async (sql) => { if (/pg_advisory_xact_lock/.test(sql)) throw new Error("canceling statement due to lock timeout"); return { rows: [], rowCount: 0 }; } }),
      (callback) => callback({ query: async () => ({ rows: [{ reserved: "x" }], rowCount: 1 }) }),
    ];
    for (const transaction of faults) {
      const decision = await failOpen({ userId: USER, role: "user" }, { transaction });
      assert.equal(decision.allowed, true);
      assert.equal(decision.source, "fallback");
    }
    assert.equal(reported.length, 3);
  });

  it("while the ledger is down this instance's bucket refuses a caller over the limit", async () => {
    ledgerFault = new Error("connection refused");
    for (let n = 1; n <= 5; n += 1) assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, true, `frame ${n}`);
    const refused = await failOpen({ userId: USER, role: "user" });
    assert.deepEqual(refused, { allowed: false, limit: 5, windowSeconds: 3600, retryAfterSeconds: 720, source: "fallback" });
    // Another user has a bucket of their own.
    assert.equal((await failOpen({ userId: OTHER, role: "user" })).allowed, true);
    assert.equal(reported.length, 7, "every failed reservation is reported");
  });

  it("frames the ledger accepted are already in the bucket, so a fault gives no fresh allowance", async () => {
    for (let n = 0; n < 3; n += 1) assert.equal((await failOpen({ userId: USER, role: "user" })).source, "ledger");
    ledgerFault = new Error("connection refused");
    assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, true);
    assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, true);
    assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, false, "3 by the ledger + 2 by the bucket = the limit of 5");
  });

  it("a frame the ledger refused takes nothing from the bucket", async () => {
    seedSlots(USER, 5, NOW);
    for (let n = 0; n < 4; n += 1) assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, false);
    ledgerFault = new Error("connection refused");
    for (let n = 0; n < 5; n += 1) assert.equal((await failOpen({ userId: USER, role: "user" })).allowed, true);
  });

  it("an admin and a cap that is off never reach the ledger or the bucket", async () => {
    ledgerFault = new Error("connection refused");
    for (let n = 0; n < 8; n += 1) {
      assert.equal((await failOpen({ userId: ADMIN, role: "admin" })).exempt, "admin");
      assert.equal((await failOpen({ userId: USER, role: "user" }, { env: { CAPTURE_FRAMES_PER_HOUR: "0" } })).exempt, "off");
    }
    assert.equal(reported.length, 0);
  });

  it("a reporter that throws does not fail the frame", async () => {
    ledgerFault = new Error("connection refused");
    const decision = await failOpen({ userId: USER, role: "user" }, { onError: () => { throw new Error("telemetry is down"); } });
    assert.equal(decision.allowed, true);
  });
});

describe("the ledger sweep", () => {
  const context = () => ({ log: () => {}, warn: () => {}, error: () => {}, invocationId: "test" });
  let savedStorage;

  beforeEach(() => {
    reset();
    savedStorage = process.env.AZURE_STORAGE_CONNECTION;
    delete process.env.AZURE_STORAGE_CONNECTION;
  });
  afterEach(() => {
    if (savedStorage === undefined) delete process.env.AZURE_STORAGE_CONNECTION;
    else process.env.AZURE_STORAGE_CONNECTION = savedStorage;
  });

  it("removes rows older than a day, whoever they belong to, in one statement", () => {
    assert.equal(limiter.PRUNE_CAPTURE_FRAME_ATTEMPTS_SQL, "DELETE FROM capture_frame_attempt WHERE created_at < now() - interval '1 day'");
  });

  it("pruneCaptureFrameAttempts reports how many rows went", async () => {
    assert.equal(await limiter.pruneCaptureFrameAttempts({ query: async () => ({ rows: [], rowCount: 7 }) }), 7);
    assert.equal(await limiter.pruneCaptureFrameAttempts({ query: async () => ({ rows: [], rowCount: null }) }), 0);
  });

  it("the capture-frame-sweep timer prunes the ledger, also with no storage account configured", async () => {
    const now = Date.now();
    ledger.push({ userId: USER, at: now - 25 * HOUR_MS }, { userId: OTHER, at: now - 49 * HOUR_MS }, { userId: USER, at: now - 2 * HOUR_MS }, { userId: OTHER, at: now - MINUTE_MS });
    await sweepTimer.runCaptureFrameSweep({}, context());
    assert.deepEqual(ledger.map((row) => row.userId), [USER, OTHER], "the two rows younger than a day stay");
    assert.deepEqual(metrics, [
      { name: "capture_frame_sweep.attemptsPruned", value: 2 },
      { name: "capture_frame_sweep.sessionsClosed", value: 0 },
    ]);
    assert.ok(events.some((e) => e.name === "capture_frame_sweep.skipped"), "the blob sweep then runs its own course");
  });

  it("a failed prune is reported and does not stop the steps after it", async () => {
    pruneFault = new Error('relation "capture_frame_attempt" does not exist');
    await assert.rejects(sweepTimer.runCaptureFrameSweep({}, context()), /capture-frame-sweep failed: relation "capture_frame_attempt" does not exist/);
    assert.deepEqual(exceptions.map((e) => e.properties), [{ area: "capture-frame-sweep", stage: "attempts" }]);
    assert.deepEqual(metrics.map((m) => m.name), ["capture_frame_sweep.sessionsClosed"]);
    assert.ok(events.some((e) => e.name === "capture_frame_sweep.skipped"));
  });
});

describe("captureFrameLimitResponse", () => {
  it("answers 429 with Retry-After and a sentence that says how long to wait", () => {
    const response = limiter.captureFrameLimitResponse({ allowed: false, limit: 300, windowSeconds: 3600, retryAfterSeconds: 700 });
    assert.equal(response.status, 429);
    assert.equal(response.headers["Retry-After"], "700");
    assert.equal(response.headers["Access-Control-Expose-Headers"], "Retry-After");
    assert.deepEqual(response.jsonBody, {
      error: "You're on a roll: that's 300 photos in an hour, the most Rapid Add can read. Everything you added is saved. Try again in about 12 minutes.",
      code: "capture_rate_limited",
      limit: 300,
      retryAfterSeconds: 700,
    });
  });

  it("rounds the wait up to whole minutes", () => {
    assert.match(limiter.captureFrameLimitMessage(300, 1), /Try again in about a minute\.$/);
    assert.match(limiter.captureFrameLimitMessage(300, 60), /Try again in about a minute\.$/);
    assert.match(limiter.captureFrameLimitMessage(300, 61), /Try again in about 2 minutes\.$/);
    assert.match(limiter.captureFrameLimitMessage(300, 3600), /Try again in about 60 minutes\.$/);
  });
});

// ---------------------------------------------------------------------------
// POST /api/capture/{captureId}/frame
// ---------------------------------------------------------------------------

function fakeRequest({ userId, captureId, body, origin }) {
  const headers = new Map([["authorization", `Bearer dev:${userId}`]]);
  if (origin) headers.set("origin", origin);
  const url = `http://localhost:7071/api/capture/${captureId}/frame`;
  return {
    method: "POST",
    url,
    headers: { get: (name) => headers.get(name.toLowerCase()) || null },
    params: { captureId },
    query: new URL(url).searchParams,
    json: async () => body,
  };
}

async function sendFrame({ userId = USER, captureId = CAPTURE_IDS[userId], origin, body } = {}) {
  const route = registeredRoutes["capture-frame"];
  assert.ok(route, "capture-frame should be registered");
  return route.handler(
    fakeRequest({ userId, captureId, origin, body: body ?? { frameType: "other", imageBlobUrl: PIXEL } }),
    { log: () => {}, error: () => {}, warn: () => {}, invocationId: "test" }
  );
}

const limitedEvents = () => events.filter((e) => e.name === "capture.rate_limited");

describe("POST /api/capture/{captureId}/frame — per-user cap", () => {
  beforeEach(() => {
    reset();
    process.env.AUTH_DEV_BYPASS = "true";
    process.env.CAPTURE_FRAMES_PER_HOUR = "3";
  });
  afterEach(() => {
    delete process.env.AUTH_DEV_BYPASS;
    delete process.env.CAPTURE_FRAMES_PER_HOUR;
  });

  it("accepts frames up to the limit, then answers 429 before any image work", async () => {
    for (let n = 1; n <= 3; n += 1) {
      const res = await sendFrame();
      assert.equal(res.status, 201, `frame ${n}: ${JSON.stringify(res.jsonBody)}`);
    }
    assert.equal(frameRows.length, 3);
    assert.equal(slotsOf(USER), 3);
    assert.equal(limitedEvents().length, 0);
    const workBefore = imageWork;
    assert.ok(workBefore > 0, "accepted photos are decoded");

    const res = await sendFrame();
    assert.equal(res.status, 429);
    assert.equal(res.jsonBody.code, "capture_rate_limited");
    assert.equal(res.jsonBody.limit, 3);
    assert.match(res.jsonBody.error, /^You're on a roll: that's 3 photos in an hour, .* Try again in about 60 minutes\.$/);
    const retryAfter = Number(res.headers["Retry-After"]);
    assert.ok(retryAfter > 3590 && retryAfter <= 3600, `Retry-After ${retryAfter}`);
    assert.equal(res.jsonBody.retryAfterSeconds, retryAfter);
    assert.equal(frameRows.length, 3, "no frame row for a refused frame");
    assert.equal(slotsOf(USER), 3, "no slot for a refused frame");
    assert.equal(imageWork, workBefore, "the photo is not decoded or read");
  });

  it("takes the slot before the image is touched", async () => {
    let slotsWhenImageWorkStarted = null;
    onImageWork = () => {
      if (slotsWhenImageWorkStarted === null) slotsWhenImageWorkStarted = slotsOf(USER);
    };
    assert.equal((await sendFrame()).status, 201);
    assert.equal(slotsWhenImageWorkStarted, 1);
  });

  it("reports capture.rate_limited with the user id and the numbers only", async () => {
    seedSlots(USER, 3, Date.now());
    const res = await sendFrame();
    assert.equal(res.status, 429);
    assert.equal(limitedEvents().length, 1);
    const { properties } = limitedEvents()[0];
    assert.deepEqual(Object.keys(properties).sort(), ["limit", "retryAfterSeconds", "source", "userId", "windowSeconds"]);
    assert.equal(properties.source, "ledger");
    assert.equal(properties.userId, USER);
    assert.equal(properties.limit, 3);
    assert.equal(properties.windowSeconds, 3600);
  });

  it("an admin is never limited (the bottle eval sends about 500 frames an hour)", async () => {
    seedSlots(ADMIN, 500, Date.now(), 1000);
    for (let n = 0; n < 5; n += 1) {
      const res = await sendFrame({ userId: ADMIN });
      assert.equal(res.status, 201, JSON.stringify(res.jsonBody));
    }
    assert.equal(frameRows.length, 5);
    assert.equal(capTransactions().length, 0, "no reservation for an admin");
    assert.equal(slotsOf(ADMIN), 500, "and no slot taken");
    assert.equal(limitedEvents().length, 0);
  });

  it("one user's frames do not limit another", async () => {
    seedSlots(USER, 3, Date.now());
    assert.equal((await sendFrame({ userId: USER })).status, 429);
    assert.equal((await sendFrame({ userId: OTHER })).status, 201);
  });

  it("slots older than an hour no longer count", async () => {
    seedSlots(USER, 3, Date.now(), 61 * MINUTE_MS);
    assert.equal((await sendFrame()).status, 201);
  });

  it("a frame that is read but never saved still counts", async () => {
    // The insert fails after the photo was read (and a model call paid for): 500, no frame row.
    failFrameInsert = true;
    for (let n = 0; n < 3; n += 1) assert.equal((await sendFrame()).status, 500);
    assert.equal(frameRows.length, 0);
    assert.equal(slotsOf(USER), 3);
    assert.equal((await sendFrame()).status, 429);
  });

  it("deleting frames or photos does not give the slots back", async () => {
    for (let n = 0; n < 3; n += 1) assert.equal((await sendFrame()).status, 201);
    frameRows = []; // what deleting the image_asset a frame references does, by cascade
    assert.equal((await sendFrame()).status, 429);
  });

  it("a request refused for another reason takes no slot", async () => {
    // Someone else's session: 404.
    assert.equal((await sendFrame({ userId: USER, captureId: CAPTURE_IDS[OTHER] })).status, 404);
    // An image the caller does not own: 404.
    assert.equal((await sendFrame({ body: { frameType: "label", imageId: OTHERS_IMAGE_ID } })).status, 404);
    // A malformed body: 400.
    assert.equal((await sendFrame({ body: { frameType: "nonsense", imageBlobUrl: PIXEL } })).status, 400);
    assert.equal(slotsOf(USER), 0);
    assert.equal(capTransactions().length, 0);
  });

  it("someone else's session is still 404 when the caller is limited", async () => {
    seedSlots(USER, 3, Date.now());
    assert.equal((await sendFrame({ userId: USER, captureId: CAPTURE_IDS[OTHER] })).status, 404);
  });

  it("a browser can read Retry-After through CORS", async () => {
    seedSlots(USER, 3, Date.now());
    const res = await sendFrame({ origin: "http://localhost:3000" });
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("Retry-After")) > 0);
    const exposed = res.headers.get("Access-Control-Expose-Headers").split(",").map((h) => h.trim().toLowerCase());
    assert.ok(exposed.includes("retry-after"));
    assert.ok(exposed.includes("request-context"), "the header withCors exposes is kept");
  });

  it("fails open: when the reservation throws, the frame is accepted and the fault is reported", async () => {
    ledgerFault = new Error('relation "capture_frame_attempt" does not exist');
    const res = await sendFrame();
    assert.equal(res.status, 201, JSON.stringify(res.jsonBody));
    assert.equal(frameRows.length, 1);
    assert.equal(exceptions.length, 1);
    assert.equal(exceptions[0].error, ledgerFault);
    assert.deepEqual(exceptions[0].properties, { area: "capture", stage: "rate-limit" });
    assert.equal(limitedEvents().length, 0);
  });

  it("while the reservation keeps failing, this instance's limiter refuses a caller over the limit", async () => {
    ledgerFault = new Error("timeout exceeded when trying to connect");
    for (let n = 1; n <= 3; n += 1) assert.equal((await sendFrame()).status, 201, `frame ${n}`);
    const workBefore = imageWork;

    const res = await sendFrame();
    assert.equal(res.status, 429);
    assert.equal(res.jsonBody.code, "capture_rate_limited");
    assert.equal(res.jsonBody.limit, 3);
    assert.equal(res.headers["Retry-After"], "1200", "one token of a 3-an-hour bucket");
    assert.match(res.jsonBody.error, /Try again in about 20 minutes\.$/);
    assert.equal(imageWork, workBefore, "the photo is not decoded or read");
    assert.equal(frameRows.length, 3);
    assert.equal(exceptions.length, 4, "each failed reservation is reported");
    assert.equal(limitedEvents().length, 1);
    assert.equal(limitedEvents()[0].properties.source, "fallback");

    // Another user is judged on their own bucket, and an admin is never judged at all.
    assert.equal((await sendFrame({ userId: OTHER })).status, 201);
    assert.equal((await sendFrame({ userId: ADMIN })).status, 201);
    assert.equal(exceptions.length, 5, "the admin's frame never tried the reservation");
  });

  it("works with the variable unset (300 an hour)", async () => {
    delete process.env.CAPTURE_FRAMES_PER_HOUR;
    seedSlots(USER, 59, Date.now());
    assert.equal((await sendFrame()).status, 201);
    assert.equal(slotsOf(USER), 60);
  });
});

describe("capture routes — input limits (#672)", () => {
  beforeEach(() => {
    reset();
    process.env.AUTH_DEV_BYPASS = "true";
  });
  afterEach(() => {
    delete process.env.AUTH_DEV_BYPASS;
  });

  it("refuses a photo that cannot be decoded and stores nothing", async () => {
    const res = await sendFrame({
      body: { frameType: "other", imageBlobUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBD" },
    });
    assert.equal(res.status, 400, JSON.stringify(res.jsonBody));
    assert.match(res.jsonBody.error, /could not be read/);
    assert.equal(frameRows.length, 0);
  });

  it("refuses an oversized quality object", async () => {
    const res = await sendFrame({
      body: { frameType: "other", imageBlobUrl: PIXEL, quality: { note: "x".repeat(17 * 1024) } },
    });
    assert.equal(res.status, 400);
    assert.equal(res.jsonBody.error, "quality is too large");
    assert.equal(frameRows.length, 0);
  });
});
