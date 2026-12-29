/**
 * How a capture session ends (#606): which outcome each route records and for whom, and the
 * stale-session batch. Runs without a database (same mocking as polish-create-capture); the SQL
 * rules themselves run in capture-replay.e2e.test.cjs.
 */
const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

delete process.env.REDIS_URL;
delete process.env.REDIS_KEY;

const routes = {};
const CALLER = 1;
const OTHER = 2;
const CAPTURE_ID = "3f2b8c1e-6f1a-4c55-9a7e-0b1c2d3e4f50";
const RANK = ["abandoned", "dismissed", "wishlisted", "added"];

let db;
function reset({ owner = CALLER, status = "processing", outcome = null, question = null, rowStatus = null, metadata = {}, meanwhile = {}, score, questionError = null } = {}) {
  db = { meanwhile, score, questionError, session: { owner, status, outcome, metadata }, question, rowStatus, inventoryWrites: 0, committed: 0, calls: [], role: "user" };
}
reset();

async function run(sql, params = []) {
  const text = String(sql);
  db.calls.push({ text, params });
  if (/FROM\s+app_user/i.test(text)) return { rows: [{ user_id: CALLER, external_id: "e", email: null, role: db.role }] };
  if (/^UPDATE capture_session cs\nSET outcome/m.test(text)) {
    const [captureId, userId, outcome, order] = params;
    assert.deepEqual(order, RANK);
    assert.match(text, /capture_uuid = \$1::uuid\s+AND user_id = \$2\s+FOR NO KEY UPDATE/);
    if (captureId !== CAPTURE_ID || userId !== db.session.owner) return { rows: [] };
    const previousOutcome = db.session.outcome;
    if (RANK.indexOf(outcome) > RANK.indexOf(previousOutcome)) db.session.outcome = outcome;
    return {
      rows: [{ outcome: db.session.outcome, previousOutcome, endedAt: new Date("2026-12-24T10:00:00Z"), metadata: db.session.metadata }],
    };
  }
  if (/FROM\s+capture_session/i.test(text)) {
    const mine = params[0] === CAPTURE_ID && params[1] === db.session.owner;
    const { status, outcome, metadata } = db.session;
    const row = { id: 77, captureId: CAPTURE_ID, status, outcome, metadata };
    // What another request on the scan committed between the first read and the lock.
    if (/FOR NO KEY UPDATE$/.test(text)) Object.assign(row, db.meanwhile);
    return { rows: mine ? [row] : [] };
  }
  if (/FROM capture_question/i.test(text) && db.questionError) throw db.questionError;
  if (/FROM capture_question/i.test(text)) return { rows: db.question ? [db.question] : [] };
  if (/INSERT INTO user_inventory_item/i.test(text)) {
    db.inventoryWrites += 1;
    // $10: the status sent (NULL keeps the row's), $15: the status of a new row.
    return { rows: [{ inventoryItemId: "42", id: 42, status: params[9] ?? db.rowStatus ?? params[14] ?? "owned", inserted: db.rowStatus === null }] };
  }
  if (/SELECT 1\s+FROM shade s/i.test(text)) return { rows: [{ ok: 1 }] };
  if (/^UPDATE user_inventory_item/i.test(text)) return { rows: [{ status: db.rowStatus }] };
  if (/FROM user_inventory_item/i.test(text) && !/FROM shade/i.test(text)) return { rows: db.rowStatus ? [{ id: 42 }] : [] };
  if (/FROM shade/i.test(text)) return { rows: [{ id: "9", shadeId: "9", brand: "B", name: "N", status: "owned", ownSubmitted: false, score: db.score }] };
  return { rows: [], rowCount: 0 };
}

const mockModules = {};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};
mockModules["@azure/functions"] = {
  app: { http: (name, opts) => (routes[name] = opts), storageQueue: () => {}, timer: () => {} },
  output: { storageQueue: (opts) => opts },
};
mockModules.jose = {
  errors: { JOSEError: class JOSEError extends Error {} },
  createRemoteJWKSet: () => {},
  jwtVerify: async () => ({ payload: {} }),
};
mockModules["../lib/db"] = {
  query: run,
  transaction: async (cb) => {
    const result = await cb({ query: run });
    db.committed += 1;
    return result;
  },
};
mockModules[path.resolve(__dirname, "../dist/lib/db.js")] = mockModules["../lib/db"];
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

require("../dist/functions/capture");
require("../dist/functions/polishes");
require("../dist/functions/capture-sessions-admin");
const { captureOutcomeForStatus } = require("../dist/lib/capture-session");
const close = require("../dist/lib/capture-session-close");
const telemetry = require("../dist/lib/telemetry");

/** Every `capture.stage_failed` sent, with whether a transaction had committed by then. */
const failures = [];
const realTrackEvent = telemetry.trackEvent;
telemetry.trackEvent = (name, properties) => {
  if (name === "capture.stage_failed") failures.push({ ...properties, committed: db.committed });
  return realTrackEvent(name, properties);
};

afterEach(() => {
  reset();
  failures.length = 0;
  delete process.env.AUTH_DEV_BYPASS;
});

async function call(route, { method = "POST", params = {}, body, auth = true } = {}) {
  process.env.AUTH_DEV_BYPASS = "true";
  return routes[route].handler(
    {
      method,
      url: "http://localhost:7071/api/x",
      headers: { get: (name) => (auth && name.toLowerCase() === "authorization" ? `Bearer dev:${CALLER}` : null) },
      params,
      json: async () => body,
      text: async () => (body === undefined ? "" : JSON.stringify(body)),
    },
    { log: () => {}, warn: () => {}, error: () => {}, extraOutputs: { set: () => {}, get: () => undefined } }
  );
}
/** Session metadata as the bottle flow stores it. */
const stored = (resolver) => ({
  resolver: {
    version: "bottle-v2",
    brand: { brandId: "7", name: "Holo Taco", source: "read" },
    ...resolver,
    audit: { frameCount: 2, evidence: { shadeName: "Read Name", surfaces: { front: 1, bottom: 1 } } },
  },
});
const ASKED = stored({
  step: "needs_user_candidate_selection",
  method: "name",
  top5: [{ shadeId: 1, nameScore: 0.8, colorDistance: 0.3 }],
});
const MATCHED = stored({ step: "matched_by_name", method: "name" });

const put = (body) => call("polishes-mutate", { method: "PUT", params: { id: "9" }, body });
const dismiss = (captureId = CAPTURE_ID) => call("capture-dismiss", { params: { captureId } });

describe("captureOutcomeForStatus", () => {
  it("maps the stored status; destash and archived are never an add", () => {
    assert.equal(captureOutcomeForStatus("owned"), "added");
    assert.equal(captureOutcomeForStatus("wishlist"), "wishlisted");
    for (const status of ["destash", "archived"]) assert.equal(captureOutcomeForStatus(status), "dismissed");
    for (const status of [undefined, null]) assert.equal(captureOutcomeForStatus(status), null);
  });
});

describe("PUT /api/polishes/{id} with a captureId", () => {
  it("records added for owned and wishlisted for wishlist", async () => {
    for (const [status, outcome] of [["owned", "added"], ["wishlist", "wishlisted"]]) {
      reset();
      const res = await put({ status, captureId: CAPTURE_ID });
      assert.equal(res.status, 200, JSON.stringify(res.jsonBody));
      assert.equal(db.session.outcome, outcome);
    }
  });

  it("lets a later add replace a dismissal, an abandonment or a wishlist", async () => {
    for (const earlier of ["abandoned", "dismissed", "wishlisted"]) {
      reset({ outcome: earlier });
      await put({ status: "owned", captureId: CAPTURE_ID });
      assert.equal(db.session.outcome, "added", earlier);
    }
  });

  it("refuses another user's session with 404 and rolls the update back", async () => {
    reset({ owner: OTHER });
    const res = await put({ status: "owned", captureId: CAPTURE_ID });
    assert.equal(res.status, 404);
    assert.equal(db.session.outcome, null);
    assert.equal(db.committed, 0, "the transaction must not commit");
  });

  it("rejects a malformed captureId before any write", async () => {
    for (const captureId of ["nope", 7]) {
      const res = await put({ status: "owned", captureId });
      assert.equal(res.status, 400);
    }
    assert.equal(db.inventoryWrites, 0);
  });

  it("without a status, records the status of a row it inserts", async () => {
    for (const [body, outcome] of [[{ quantity: 1 }, "added"], [{ quantity: 0 }, "wishlisted"]]) {
      reset();
      assert.equal((await put({ ...body, captureId: CAPTURE_ID })).status, 200);
      assert.equal(db.session.outcome, outcome, JSON.stringify(body));
    }
  });

  it("without a status, leaves the outcome alone when it edits an existing row", async () => {
    for (const outcome of [null, "dismissed"]) {
      reset({ rowStatus: "owned", outcome });
      assert.equal((await put({ notes: "x", captureId: CAPTURE_ID })).status, 200);
      assert.equal(db.session.outcome, outcome);
    }
  });

  it("refuses another user's session also when the save would record nothing", async () => {
    for (const body of [{ notes: "x" }, { quantity: 1 }, { status: "destash" }, { status: "archived" }]) {
      reset({ owner: OTHER, rowStatus: "owned" });
      assert.equal((await put({ ...body, captureId: CAPTURE_ID })).status, 404, JSON.stringify(body));
      assert.equal(db.committed, 0, "the transaction must not commit");
      assert.equal(db.session.outcome, null);
    }
  });

  it("touches no session without a captureId", async () => {
    await put({ status: "owned" });
    assert.ok(!db.calls.some((c) => /capture_session/.test(c.text)));
  });
});

describe("POST /api/polishes with a captureId", () => {
  it("records the outcome of the status it was saved with", async () => {
    for (const [body, outcome] of [
      [{ status: "owned" }, "added"],
      [{ status: "wishlist", quantity: 0 }, "wishlisted"],
      [{}, "added"],
      [{ quantity: 0 }, "wishlisted"],
      // Marks the session matched, so with no outcome the timer would call it an add.
      [{ status: "archived" }, "dismissed"],
      [{ status: "destash" }, "dismissed"],
    ]) {
      reset();
      const res = await call("polishes-create", { body: { shadeId: "9", captureId: CAPTURE_ID, ...body } });
      assert.equal(res.status, 201, JSON.stringify(res.jsonBody));
      assert.equal(db.session.outcome, outcome, JSON.stringify(body));
    }
  });
});

describe("POST /api/polishes with a captureId on a shade already on the wishlist", () => {
  it("stays wishlisted when no status is sent", async () => {
    reset({ rowStatus: "wishlist" });
    const res = await call("polishes-create", { body: { shadeId: "9", captureId: CAPTURE_ID } });
    assert.equal(res.status, 201, JSON.stringify(res.jsonBody));
    assert.equal(db.session.outcome, "wishlisted");
  });
});

describe("POST /api/capture/{captureId}/answer", () => {
  it("records added when the picked candidate goes into the collection, nothing for a skip", async () => {
    const question = { id: "5", key: "candidate_select", prompt: "?", type: "single_select", options: ["9: B — N", "skip"], status: "open", createdAt: "" };
    reset({ status: "needs_question", question });
    const skipped = await call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer: "skip" } });
    assert.equal(skipped.status, 200, JSON.stringify(skipped.jsonBody));
    assert.equal(db.session.outcome, null);
    const picked = await call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer: "9:B — N" } });
    assert.equal(picked.status, 200, JSON.stringify(picked.jsonBody));
    assert.equal(picked.jsonBody.status, "matched");
    assert.equal(db.session.outcome, "added");
  });

  it("refuses a shade the scan did not offer, writes nothing and leaves the question open (#712)", async () => {
    const question = { id: "5", key: "candidate_select", prompt: "?", type: "single_select", options: ["9: B — N", "19: B — M", "skip"], status: "open", createdAt: "" };
    const calls = () => db.calls.filter((c) => /^\s*(INSERT|UPDATE|DELETE)/.test(c.text));
    for (const answer of ["1", "91: B — N", 8, { shadeId: 90 }, "B — N", ""]) {
      reset({ status: "needs_question", question });
      const res = await call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer } });
      assert.deepEqual(
        [res.status, res.jsonBody],
        [400, { error: "answer must be one of the shades offered, or skip" }],
        JSON.stringify(answer)
      );
      assert.deepEqual(calls(), [], JSON.stringify(answer));
    }
    // Every spelling of an offered id still works.
    for (const answer of ["9", 9, { shadeId: "9" }, "9: B — N"]) {
      reset({ status: "needs_question", question });
      const res = await call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer } });
      assert.equal(res.jsonBody.status, "matched", JSON.stringify([answer, res.jsonBody]));
    }
  });

  it("records a dismissal when the pick only bumps a row that stays destash", async () => {
    const question = { id: "5", key: "candidate_select", prompt: "?", type: "single_select", options: ["9: B — N", "skip"], status: "open", createdAt: "" };
    reset({ status: "needs_question", question, rowStatus: "destash" });
    const picked = await call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer: "9:B — N" } });
    assert.equal(picked.jsonBody.status, "matched", JSON.stringify(picked.jsonBody));
    assert.equal(db.session.outcome, "dismissed");
  });
});

describe("a scan another request already saved (#648)", () => {
  const finalize = () => call("capture-finalize", { params: { captureId: CAPTURE_ID } });
  const answer = (value, questionId = "5") =>
    call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { questionId, answer: value } });
  const question = { id: "5", key: "candidate_select", prompt: "?", type: "single_select", options: ["9: B — N", "skip"], status: "open", createdAt: "" };
  const writes = () => db.calls.filter((c) => /^\s*(INSERT|UPDATE|DELETE)/.test(c.text));

  it("finalize answers matched and writes nothing: saved by a finalize, or by an Add that left the status alone", async () => {
    for (const meanwhile of [{ status: "matched", outcome: "added" }, { outcome: "added" }]) {
      reset({ meanwhile });
      const res = await finalize();
      assert.deepEqual([res.status, res.jsonBody.status], [200, "matched"], JSON.stringify(res.jsonBody));
      assert.deepEqual(writes(), []);
    }
  });

  it("finalize answers with the question another finalize asked instead of replacing it", async () => {
    reset({ meanwhile: { status: "needs_question" }, question });
    const res = await finalize();
    assert.equal(res.jsonBody.status, "needs_question");
    assert.equal(res.jsonBody.question.id, "5");
    assert.deepEqual(writes(), []);
  });

  it("finalize that cannot read that question answers its own 500, whatever it had resolved itself (#1112)", async () => {
    const read = { brand: "B", shadeName: "N" };
    for (const [own, scan] of Object.entries({
      needs_question: {},
      unmatched: { metadata: read, score: 0.1 },
      matched: { metadata: read, score: 0.95 },
    })) {
      reset({ ...scan, meanwhile: { status: "processing" }, question });
      assert.equal((await finalize()).jsonBody.status, own, "without the other request");
      reset({ ...scan, meanwhile: { status: "needs_question" }, questionError: new Error("connection terminated") });
      const res = await finalize();
      assert.deepEqual([res.status, res.jsonBody.error], [500, "Failed to finalize capture"], own);
      assert.deepEqual(writes(), [], own);
    }
  });

  it("a wishlisted, dismissed or abandoned scan is not a saved bottle: finalize runs", async () => {
    for (const outcome of ["wishlisted", "dismissed", "abandoned"]) {
      reset({ outcome });
      assert.equal((await finalize()).jsonBody.status, "needs_question", outcome);
      assert.ok(writes().length > 0, outcome);
    }
  });

  it("answer gives the scan's result for a question that is closed, and adds nothing", async () => {
    reset({ status: "matched", outcome: "added", question: { ...question, status: "answered" } });
    const res = await answer("9:B — N");
    assert.deepEqual([res.status, res.jsonBody.status], [200, "matched"], JSON.stringify(res.jsonBody));
    assert.deepEqual(writes(), []);
  });

  it("answer does not add when the bottle was saved another way while the question was open", async () => {
    reset({ status: "needs_question", outcome: "added", question });
    assert.equal((await answer("9:B — N")).jsonBody.status, "matched");
    assert.deepEqual(writes(), []);
  });

  it("a repeated typed answer runs the search the first one has not finished, unless later questions followed", async () => {
    for (const newest of [true, false]) {
      reset({ question: { ...question, key: "brand_shade", status: "answered", newest } });
      const res = await answer("OPI - Big Apple Red");
      assert.equal(res.status, 200, JSON.stringify(res.jsonBody));
      assert.equal(res.jsonBody.status, newest ? "needs_question" : "processing");
      assert.ok(!db.calls.some((c) => /INSERT INTO capture_answer/.test(c.text)), "the answer is stored once");
    }
  });

  it("answers 404 for another user's session, saved or not", async () => {
    for (const status of ["processing", "matched"]) {
      reset({ owner: OTHER, status, question });
      for (const res of [await finalize(), await answer("9:B — N")]) {
        assert.deepEqual([res.status, res.jsonBody], [404, { error: "Capture session not found" }]);
      }
      assert.deepEqual(writes(), []);
    }
  });
});

describe("POST /api/capture/{captureId}/dismiss", () => {
  it("records a dismissal, also on a session the timer had closed", async () => {
    for (const outcome of [null, "abandoned"]) {
      reset({ outcome });
      const res = await dismiss();
      assert.equal(res.status, 200);
      assert.deepEqual(res.jsonBody, { captureId: CAPTURE_ID, outcome: "dismissed" });
    }
  });

  it("keeps an add or wishlist and returns it", async () => {
    for (const outcome of ["added", "wishlisted"]) {
      reset({ outcome });
      assert.equal((await dismiss()).jsonBody.outcome, outcome);
      assert.equal(db.session.outcome, outcome);
    }
  });

  it("answers 404 for another user's session and changes nothing", async () => {
    reset({ owner: OTHER });
    assert.equal((await dismiss()).status, 404);
    assert.equal(db.session.outcome, null);
    assert.ok(!db.calls.some((c) => /^UPDATE/.test(c.text)));
  });

  it("needs a UUID and a signed-in user, and lists OPTIONS", async () => {
    assert.equal((await dismiss("nope")).status, 400);
    assert.equal((await call("capture-dismiss", { params: { captureId: CAPTURE_ID }, auth: false })).status, 401);
    assert.deepEqual(routes["capture-dismiss"].methods, ["POST", "OPTIONS"]);
  });
});

describe("capture.stage_failed (#537)", () => {
  it("is sent once per scan, whatever is retried or recorded later", async () => {
    reset({ metadata: ASKED });
    await dismiss();
    await dismiss();
    await put({ status: "wishlist", captureId: CAPTURE_ID });
    await put({ status: "owned", captureId: CAPTURE_ID });
    assert.equal(db.session.outcome, "added");
    assert.equal(failures.length, 1);
    assert.deepEqual(failures[0], {
      captureId: CAPTURE_ID,
      stage: "color_not_confirmed",
      verdict: "ask",
      brand: "Holo Taco",
      brandSource: "read",
      outcome: "dismissed",
      frames: 2,
      endedAt: "2026-12-24T10:00:00.000Z",
      committed: 1,
    });
  });

  it("is sent by every route that ends a scan, after its transaction committed", async () => {
    const question = { id: "5", key: "candidate_select", prompt: "?", type: "single_select", options: ["9: B — N", "skip"], status: "open", createdAt: "" };
    const endings = {
      put: () => put({ status: "owned", captureId: CAPTURE_ID }),
      create: () => call("polishes-create", { body: { shadeId: "9", captureId: CAPTURE_ID, status: "owned" } }),
      answer: () => call("capture-answer", { params: { captureId: CAPTURE_ID }, body: { answer: "9:B — N" } }),
    };
    for (const [name, end] of Object.entries(endings)) {
      reset({ metadata: ASKED, question });
      failures.length = 0;
      const res = await end();
      assert.ok(res.status < 300, `${name}: ${JSON.stringify(res.jsonBody)}`);
      assert.deepEqual(failures.map((f) => [f.outcome, f.committed]), [["added", 1]], name);
    }
  });

  it("is not sent for a clean match, a refused session or an edit that ends no scan", async () => {
    reset({ metadata: MATCHED });
    await dismiss();
    reset({ metadata: ASKED, owner: OTHER });
    await put({ status: "owned", captureId: CAPTURE_ID });
    reset({ metadata: ASKED, rowStatus: "owned" });
    await put({ notes: "x", captureId: CAPTURE_ID });
    assert.deepEqual(failures, []);
  });

  it("never fails the save it follows", async () => {
    reset({ metadata: { pipeline: "junk", resolver: { version: "bottle-v2", step: "create_card", top5: 7, audit: { frameCount: 1 } } } });
    assert.equal((await dismiss()).status, 200);
  });
});

describe("closing stale capture sessions", () => {
  const rows = [
    { id: "3", status: "processing", outcome: "abandoned" },
    { id: "4", status: "matched", outcome: "added" },
    { id: "9", status: "processing", outcome: "abandoned" },
  ];
  /** `updated`: the rows the UPDATE closes (default: `closedPerCall` or all of the batch, without data). */
  function fake(all, closedPerCall, updated) {
    const calls = [];
    return {
      calls,
      query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql === close.SELECT_STALE_CAPTURE_SESSIONS_SQL) {
          return { rows: all.filter((r) => Number(r.id) > params[1]).slice(0, params[2]), rowCount: 0 };
        }
        const closed = closedPerCall ?? params[1].length;
        return { rows: updated ?? [], rowCount: updated?.length ?? closed };
      },
    };
  }

  it("validates the body and defaults to a dry run", () => {
    assert.deepEqual(close.parseCloseCaptureSessionsBody({}), { afterCaptureSessionId: 0, limit: 500, dryRun: true });
    assert.match(close.parseCloseCaptureSessionsBody({ limit: 2001 }), /limit/);
    assert.match(close.parseCloseCaptureSessionsBody({ afterCaptureSessionId: -1 }), /afterCaptureSessionId/);
    assert.match(close.parseCloseCaptureSessionsBody({ dryRun: "no" }), /dryRun/);
  });

  it("reports without writing in a dry run", async () => {
    const deps = fake(rows);
    const report = await close.closeStaleCaptureSessionsBatch(deps, { afterCaptureSessionId: 0, limit: 500, dryRun: true });
    assert.deepEqual(report, {
      dryRun: true,
      scanned: 3,
      closed: 0,
      byOutcome: { abandoned: 2, added: 1 },
      byStatus: { processing: 2, matched: 1 },
      nextAfterCaptureSessionId: null,
    });
    assert.equal(deps.calls.length, 1);
    assert.deepEqual(deps.calls[0].params, [24, 0, 500]);
  });

  it("closes the batch, re-checks the rule and pages by id", async () => {
    // One of the two was used again between the scan and the write.
    const deps = fake(rows, 1);
    const report = await close.closeStaleCaptureSessionsBatch(deps, { afterCaptureSessionId: 0, limit: 2, dryRun: false });
    assert.equal(report.closed, 1);
    assert.equal(report.nextAfterCaptureSessionId, 4);
    assert.equal(deps.calls[1].sql, close.CLOSE_STALE_CAPTURE_SESSIONS_SQL);
    assert.deepEqual(deps.calls[1].params, [24, ["3", "4"], ["abandoned", "added"]]);
    assert.match(close.CLOSE_STALE_CAPTURE_SESSIONS_SQL, /cs\.outcome IS NULL\s+AND cs\.updated_at < now\(\)/);
  });

  it("an old matched session is never an add when its row is destash or archived", () => {
    // The rule is SQL (run in capture-replay.e2e.test.cjs): this branch must come before 'added'.
    const sql = close.SELECT_STALE_CAPTURE_SESSIONS_SQL;
    const putAway = sql.indexOf("WHEN saved.status IN ('destash', 'archived') THEN 'dismissed'");
    assert.ok(putAway > 0 && putAway < sql.indexOf("ELSE 'added'"));
    assert.match(sql, /WHERE ui\.user_id = cs\.user_id\s+AND \(/);
  });

  it("reports each scan it closes, and none in a dry run", async () => {
    const stale = [
      { id: "3", captureId: "a", status: "processing", outcome: "abandoned", endedAt: "2026-12-20T08:00:00Z", metadata: ASKED },
      { id: "4", captureId: "b", status: "matched", outcome: "added", endedAt: "2026-12-20T08:00:00Z", metadata: MATCHED },
    ];
    const options = { afterCaptureSessionId: 0, limit: 500 };
    await close.closeStaleCaptureSessionsBatch(fake(stale, undefined, stale), { ...options, dryRun: true });
    assert.deepEqual(failures, []);
    await close.closeStaleCaptureSessionsBatch(fake(stale, undefined, stale), { ...options, dryRun: false });
    assert.deepEqual(failures.map((f) => [f.captureId, f.outcome, f.endedAt]), [["a", "abandoned", "2026-12-20T08:00:00.000Z"]]);
    assert.match(close.CLOSE_STALE_CAPTURE_SESSIONS_SQL, /RETURNING cs\.capture_uuid/);
  });

  it("reports only the scans the write closed, not every stale one it found", async () => {
    const stale = ["a", "b"].map((captureId, i) => ({
      id: String(i + 1), captureId, status: "processing", outcome: "abandoned", endedAt: "2026-12-20T08:00:00Z", metadata: ASKED,
    }));
    // "a" ended or was used again between the scan and the write.
    const deps = fake(stale, undefined, [stale[1]]);
    const report = await close.closeStaleCaptureSessionsBatch(deps, { afterCaptureSessionId: 0, limit: 500, dryRun: false });
    assert.deepEqual([report.scanned, report.closed], [2, 1]);
    assert.deepEqual(failures.map((f) => f.captureId), ["b"]);
  });

  it("the timer pages until nothing is stale", async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ id: String(i + 1), status: "processing", outcome: "abandoned" }));
    assert.equal(await close.closeStaleCaptureSessions(fake(many)), 501);
    assert.equal(await close.closeStaleCaptureSessions(fake([])), 0);
  });

  it("the endpoint is admin-only and a dry run by default", async () => {
    assert.equal((await call("capture-admin-sessions-backfill", { auth: false })).status, 401);
    assert.equal((await call("capture-admin-sessions-backfill")).status, 403);
    db.role = "admin";
    const res = await call("capture-admin-sessions-backfill");
    assert.equal(res.status, 200, JSON.stringify(res.jsonBody));
    assert.equal(res.jsonBody.dryRun, true);
    assert.deepEqual(routes["capture-admin-sessions-backfill"].methods, ["POST", "OPTIONS"]);
  });
});

describe("POST /api/capture/start", () => {
  it("never keeps a client-sent resolver verdict or photo count (#537)", async () => {
    const metadata = { resolver: { step: "create_card" }, pipeline: { ingest: { framesReceived: 5 } }, source: "x" };
    await call("capture-start", { body: { metadata } });
    const insert = db.calls.find((c) => /INSERT INTO capture_session/.test(c.text));
    assert.ok(insert, "the session is inserted");
    const kept = insert.params[2];
    assert.equal(kept.resolver, undefined);
    assert.equal(kept.pipeline.ingest.framesReceived, 0);
    assert.equal(kept.source, "x");
  });
});
