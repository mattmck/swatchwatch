/**
 * Per-user cap on capture frames (#568): more than CAPTURE_FRAMES_PER_HOUR frames from one user in
 * a rolling hour gets 429 with Retry-After.
 *
 * - `lib/capture-rate-limit`: the setting, under / at / over the limit, the window rolling over,
 *   per-user counting, the admin exemption and the 429 response.
 * - `POST /api/capture/{captureId}/frame`: the handler refuses before any image work or insert,
 *   reports `capture.rate_limited` with the user id only, and lets an admin through.
 *
 * Runs without a database: SQL goes through an in-memory fake that answers the limit query the
 * way Postgres would (the caller's frames newer than $2, newest first, OFFSET $3 LIMIT 1).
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
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** capture_frame rows as the limit query sees them: who sent the frame and when (epoch ms). */
let frames;
let sqlCalls;
let events;
let imageWork;

function isLimitQuery(sql) {
  return /FROM capture_session cs\s+JOIN capture_frame cf/i.test(String(sql)) && /OFFSET \$3/i.test(String(sql));
}

/** What Postgres answers for CAPTURE_FRAME_LIMIT_SQL over `frames`. */
function answerLimitQuery(sql, params) {
  const norm = String(sql).replace(/\s+/g, " ");
  // Scoped to the caller through the session's owner, never by anything the client sends.
  assert.match(norm, /WHERE cs\.user_id = \$1/);
  assert.match(norm, /cf\.created_at > \$2::timestamptz/);
  assert.match(norm, /ORDER BY cf\.created_at DESC OFFSET \$3 LIMIT 1/);
  const [userId, since, offset] = params;
  assert.equal(typeof userId, "number");
  assert.ok(Number.isInteger(offset) && offset >= 0, "OFFSET is limit - 1");
  const sinceMs = Date.parse(since);
  assert.ok(Number.isFinite(sinceMs), "window start is an ISO timestamp");
  const mine = frames
    .filter((f) => f.userId === userId && f.at > sinceMs)
    .map((f) => f.at)
    .sort((a, b) => b - a);
  return mine.length > offset ? { rows: [{ createdAtMs: mine[offset] }], rowCount: 1 } : { rows: [], rowCount: 0 };
}

async function fakeQuery(sql, params = []) {
  const text = String(sql);
  sqlCalls.push({ sql: text, params });
  const norm = text.replace(/\s+/g, " ");
  if (/FROM app_user/i.test(norm) && /WHERE user_id = \$1/i.test(norm)) {
    const user = USERS[Number(params[0])];
    return { rows: user ? [user] : [], rowCount: user ? 1 : 0 };
  }
  if (isLimitQuery(text)) return answerLimitQuery(text, params);
  if (/FROM capture_session/i.test(norm) && /^\s*SELECT/i.test(text)) {
    const owner = Number(params[1]);
    if (params[0] !== CAPTURE_IDS[owner]) return { rows: [], rowCount: 0 };
    return {
      rows: [{ id: 700 + owner, captureId: params[0], status: "processing", topConfidence: null, acceptedEntityType: null, acceptedEntityId: null, metadata: {} }],
      rowCount: 1,
    };
  }
  if (/INSERT INTO image_asset/i.test(norm)) return { rows: [{ imageId: "9001" }], rowCount: 1 };
  if (/INSERT INTO capture_frame/i.test(norm)) {
    frames.push({ userId: Number(params[0]) - 700, at: Date.now() });
    return { rows: [{ frameId: String(frames.length) }], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
}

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
  transaction: async (cb) => cb({ query: (sql, params) => fakeQuery(sql, params) }),
  getPool: () => ({}),
  closePool: async () => {},
};
registerMock(path.resolve(__dirname, "../dist/lib/db.js"), dbMock);
registerMock("../lib/db", dbMock);
registerMock("./db", dbMock);
const telemetryMock = {
  trackEvent: (name, properties) => events.push({ name, properties }),
  trackMetric: () => {},
  trackException: () => {},
};
registerMock("../lib/telemetry", telemetryMock);
registerMock("./telemetry", telemetryMock);
registerMock("../lib/ocr", { extractTextFromImage: async () => null });
registerMock("../lib/ocr-parser", { parseLabelText: async () => null });
registerMock("../lib/blob-storage", {
  checkStorageImageUrl: () => "not allowed",
  stripImageMetadata: async (bytes) => {
    imageWork += 1;
    return bytes;
  },
  validateImageUpload: (contentType) => String(contentType || "").split(";")[0].trim().toLowerCase(),
});
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const limiter = require("../dist/lib/capture-rate-limit");
require("../dist/functions/capture");

function reset() {
  frames = [];
  sqlCalls = [];
  events = [];
  imageWork = 0;
}
reset();

/** `count` frames by `userId`, one a minute, the newest `newestAgoMs` before `now`. */
function seedFrames(userId, count, now, newestAgoMs = MINUTE_MS) {
  for (let i = 0; i < count; i += 1) frames.push({ userId, at: now - newestAgoMs - i * MINUTE_MS });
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

describe("checkCaptureFrameLimit", () => {
  const NOW = Date.parse("2026-12-23T12:00:00.000Z");
  const env = { CAPTURE_FRAMES_PER_HOUR: "5" };
  const check = (caller, overrides = {}) =>
    limiter.checkCaptureFrameLimit(caller, { query: fakeQuery, now: () => NOW, env, ...overrides });

  beforeEach(reset);

  it("under the limit: allowed, with one query scoped to the caller", async () => {
    seedFrames(USER, 3, NOW);
    const decision = await check({ userId: USER, role: "user" });
    assert.deepEqual(decision, { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0 });
    assert.equal(sqlCalls.length, 1);
    assert.equal(sqlCalls[0].sql, limiter.CAPTURE_FRAME_LIMIT_SQL);
    assert.deepEqual(sqlCalls[0].params, [USER, new Date(NOW - HOUR_MS).toISOString(), 4]);
  });

  it("at the limit: the frame that reaches the limit is still accepted", async () => {
    seedFrames(USER, 4, NOW);
    assert.equal((await check({ userId: USER, role: "user" })).allowed, true, "the 5th of 5 is allowed");
  });

  it("over the limit: refused, and Retry-After is when the oldest counted frame leaves the window", async () => {
    // 5 frames, 1 to 5 minutes old. The 5th newest is 5 minutes old and leaves the window in 55.
    seedFrames(USER, 5, NOW);
    const decision = await check({ userId: USER, role: "user" });
    assert.deepEqual(decision, { allowed: false, limit: 5, windowSeconds: 3600, retryAfterSeconds: 55 * 60 });
  });

  it("well over the limit (a lowered setting, or a burst): waits for the frame that frees a slot", async () => {
    // 8 frames 1 to 8 minutes old with a limit of 5: a slot is free once only 4 remain, which is
    // when the 5th newest (5 minutes old) leaves, not when the oldest does.
    seedFrames(USER, 8, NOW);
    const decision = await check({ userId: USER, role: "user" });
    assert.equal(decision.allowed, false);
    assert.equal(decision.retryAfterSeconds, 55 * 60);
  });

  it("the window rolls over: frames older than an hour no longer count", async () => {
    seedFrames(USER, 5, NOW);
    assert.equal((await check({ userId: USER, role: "user" })).allowed, false);

    // 54 minutes on, every frame is still inside the hour; the oldest has 1 minute left.
    const later = NOW + 54 * MINUTE_MS;
    const stillLimited = await check({ userId: USER, role: "user" }, { now: () => later });
    assert.equal(stillLimited.allowed, false);
    assert.equal(stillLimited.retryAfterSeconds, 60);

    // Just past the moment Retry-After named: one slot is free, so one frame is accepted.
    const freed = NOW + 55 * MINUTE_MS + 1000;
    assert.equal((await check({ userId: USER, role: "user" }, { now: () => freed })).allowed, true);
    // That frame fills the slot again; the next wait is for the frame that was 4 minutes old.
    frames.push({ userId: USER, at: freed });
    const again = await check({ userId: USER, role: "user" }, { now: () => freed });
    assert.equal(again.allowed, false);
    assert.equal(again.retryAfterSeconds, 59);

    // More than an hour after the last frame: nothing counts.
    assert.equal((await check({ userId: USER, role: "user" }, { now: () => freed + HOUR_MS + 1 })).allowed, true);
  });

  it("a frame exactly an hour old is outside the window", async () => {
    seedFrames(USER, 5, NOW, 56 * MINUTE_MS); // 56 to 60 minutes old
    assert.equal((await check({ userId: USER, role: "user" })).allowed, true);
  });

  it("counts per user id: another user's frames never limit the caller", async () => {
    seedFrames(OTHER, 50, NOW);
    seedFrames(USER, 2, NOW);
    assert.equal((await check({ userId: USER, role: "user" })).allowed, true);
    assert.equal((await check({ userId: OTHER, role: "user" })).allowed, false);
  });

  it("an admin is exempt, and no count is made", async () => {
    seedFrames(ADMIN, 500, NOW, 1000);
    const decision = await check({ userId: ADMIN, role: "admin" });
    assert.deepEqual(decision, { allowed: true, limit: 5, windowSeconds: 3600, retryAfterSeconds: 0, exempt: "admin" });
    assert.equal(sqlCalls.length, 0);
  });

  it("a caller with no known role is limited like any user", async () => {
    seedFrames(USER, 5, NOW);
    assert.equal((await check({ userId: USER })).allowed, false);
    assert.equal((await check({ userId: USER, role: null })).allowed, false);
    assert.equal((await check({ userId: USER, role: "Admin " })).allowed, false, "only the exact role is exempt");
  });

  it("0 turns the cap off without a query", async () => {
    seedFrames(USER, 500, NOW, 1000);
    const decision = await check({ userId: USER, role: "user" }, { env: { CAPTURE_FRAMES_PER_HOUR: "0" } });
    assert.equal(decision.allowed, true);
    assert.equal(decision.exempt, "off");
    assert.equal(sqlCalls.length, 0);
  });

  it("uses the default of 300 when the variable is unset", async () => {
    for (let i = 0; i < 299; i += 1) frames.push({ userId: USER, at: NOW - 1000 - i * 1000 }); // one a second
    assert.equal((await check({ userId: USER, role: "user" }, { env: {} })).allowed, true);
    frames.push({ userId: USER, at: NOW - 500 });
    const decision = await check({ userId: USER, role: "user" }, { env: {} });
    assert.equal(decision.allowed, false);
    assert.equal(decision.limit, 300);
  });

  it("a failed or unreadable count is thrown, never read as allowed", async () => {
    await assert.rejects(
      check({ userId: USER, role: "user" }, { query: async () => { throw new Error("connection refused"); } }),
      /connection refused/
    );
    await assert.rejects(
      check({ userId: USER, role: "user" }, { query: async () => ({ rows: [{ id: 7 }], rowCount: 1 }) }),
      /no timestamp/
    );
  });
});

describe("captureFrameLimitResponse", () => {
  it("answers 429 with Retry-After and a sentence that says how long to wait", () => {
    const response = limiter.captureFrameLimitResponse({ allowed: false, limit: 300, windowSeconds: 3600, retryAfterSeconds: 700 });
    assert.equal(response.status, 429);
    assert.equal(response.headers["Retry-After"], "700");
    assert.equal(response.headers["Access-Control-Expose-Headers"], "Retry-After");
    assert.deepEqual(response.jsonBody, {
      error: "That's 300 photos in the last hour, the most Rapid Add can read. Try again in about 12 minutes.",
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

async function sendFrame({ userId = USER, captureId = CAPTURE_IDS[userId], origin } = {}) {
  const route = registeredRoutes["capture-frame"];
  assert.ok(route, "capture-frame should be registered");
  return route.handler(
    fakeRequest({ userId, captureId, origin, body: { frameType: "other", imageBlobUrl: PIXEL } }),
    { log: () => {}, error: () => {}, warn: () => {}, invocationId: "test" }
  );
}

const inserts = () => sqlCalls.filter((c) => /INSERT INTO capture_frame/i.test(c.sql)).length;
const limitQueries = () => sqlCalls.filter((c) => isLimitQuery(c.sql)).length;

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
    assert.equal(inserts(), 3);
    assert.equal(events.filter((e) => e.name === "capture.rate_limited").length, 0);
    const workBefore = imageWork;

    const res = await sendFrame();
    assert.equal(res.status, 429);
    assert.equal(res.jsonBody.code, "capture_rate_limited");
    assert.equal(res.jsonBody.limit, 3);
    assert.match(res.jsonBody.error, /^That's 3 photos in the last hour, .* Try again in about 60 minutes\.$/);
    const retryAfter = Number(res.headers["Retry-After"]);
    assert.ok(retryAfter > 3590 && retryAfter <= 3600, `Retry-After ${retryAfter}`);
    assert.equal(res.jsonBody.retryAfterSeconds, retryAfter);
    assert.equal(inserts(), 3, "no frame row for a refused frame");
    assert.equal(imageWork, workBefore, "the photo is not decoded or read");
  });

  it("reports capture.rate_limited with the user id and the numbers only", async () => {
    seedFrames(USER, 3, Date.now());
    const res = await sendFrame();
    assert.equal(res.status, 429);
    const limited = events.filter((e) => e.name === "capture.rate_limited");
    assert.equal(limited.length, 1);
    assert.deepEqual(Object.keys(limited[0].properties).sort(), ["limit", "retryAfterSeconds", "userId", "windowSeconds"]);
    assert.equal(limited[0].properties.userId, USER);
    assert.equal(limited[0].properties.limit, 3);
    assert.equal(limited[0].properties.windowSeconds, 3600);
  });

  it("an admin is never limited (the bottle eval sends about 500 frames an hour)", async () => {
    seedFrames(ADMIN, 500, Date.now(), 1000);
    for (let n = 0; n < 5; n += 1) {
      const res = await sendFrame({ userId: ADMIN });
      assert.equal(res.status, 201, JSON.stringify(res.jsonBody));
    }
    assert.equal(inserts(), 5);
    assert.equal(limitQueries(), 0, "no count for an admin");
    assert.equal(events.filter((e) => e.name === "capture.rate_limited").length, 0);
  });

  it("one user's frames do not limit another", async () => {
    seedFrames(USER, 3, Date.now());
    assert.equal((await sendFrame({ userId: USER })).status, 429);
    assert.equal((await sendFrame({ userId: OTHER })).status, 201);
  });

  it("frames older than an hour no longer count", async () => {
    seedFrames(USER, 3, Date.now(), 61 * MINUTE_MS);
    assert.equal((await sendFrame()).status, 201);
  });

  it("someone else's session is still 404, limited or not", async () => {
    seedFrames(USER, 3, Date.now());
    const res = await sendFrame({ userId: USER, captureId: CAPTURE_IDS[OTHER] });
    assert.equal(res.status, 404);
    assert.equal(limitQueries(), 0);
  });

  it("a browser can read Retry-After through CORS", async () => {
    seedFrames(USER, 3, Date.now());
    const res = await sendFrame({ origin: "http://localhost:3000" });
    assert.equal(res.status, 429);
    assert.ok(Number(res.headers.get("Retry-After")) > 0);
    const exposed = res.headers.get("Access-Control-Expose-Headers").split(",").map((h) => h.trim().toLowerCase());
    assert.ok(exposed.includes("retry-after"));
    assert.ok(exposed.includes("request-context"), "the header withCors exposes is kept");
  });

  it("works with the variable unset (300 an hour)", async () => {
    delete process.env.CAPTURE_FRAMES_PER_HOUR;
    seedFrames(USER, 59, Date.now());
    assert.equal((await sendFrame()).status, 201);
  });
});
