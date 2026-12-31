/** User-facing features (#969): evaluation, the in-memory table, the flags endpoint and the admin routes. */
const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");

const routes = {};
let db;

/** A tiny feature_flag / app_user store answering the statements these modules send. */
async function fakeQuery(sql, params = []) {
  const text = String(sql);
  db.statements.push(text);
  if (db.hang) return new Promise(() => {});
  if (db.fail) throw new Error("simulated database failure");
  if (/^\s*SELECT name, enabled, audience/.test(text)) {
    db.reads += 1;
    return { rows: db.rows.map((row) => ({ ...row, userIds: row.userIds.map(String) })) };
  }
  if (/FROM feature_flag f/.test(text)) {
    return {
      rows: db.rows.map(({ userIds, ...row }) => ({
        ...row,
        updatedAt: null,
        updatedBy: null,
        users: userIds.map((userId) => ({ userId, label: `#${userId}` })),
      })),
    };
  }
  if (/FOR KEY SHARE/.test(text)) {
    return { rows: params[0].filter((id) => db.users[id]).map((id) => ({ id: String(id) })) };
  }
  if (/FROM app_user/.test(text)) {
    const user = db.users[params[0]];
    return { rows: user ? [{ user_id: params[0], external_id: `x${params[0]}`, email: null, role: user.role, suspended: user.suspended }] : [] };
  }
  if (/INSERT INTO feature_flag/.test(text)) {
    if (!db.rows.some((row) => row.name === params[0])) db.rows.push(row(params[0], false));
    return { rows: [] };
  }
  if (/FOR UPDATE/.test(text)) {
    const found = db.rows.find((candidate) => candidate.name === params[0]);
    return { rows: [{ ...found, userIds: found.userIds.map(String) }] };
  }
  if (/UPDATE feature_flag/.test(text)) {
    const [name, enabled, audience, userIds] = params;
    db.rows = db.rows.map((existing) => (existing.name === name ? { name, enabled, audience, userIds } : existing));
    return { rows: [] };
  }
  if (/INSERT INTO admin_audit_event/.test(text)) {
    db.audit.push({ actor: params[0], target: params[1], action: params[2], changes: JSON.parse(params[3]) });
    return { rows: [] };
  }
  throw new Error(`unexpected SQL: ${text}`);
}

const dbPath = require.resolve("../dist/lib/db");
const originalLoad = Module._load;
Module._load = function (request, parent, ...rest) {
  if (request === "@azure/functions") return { app: { http: (name, opts) => (routes[name] = opts) } };
  if (request.endsWith("/db") && Module._resolveFilename(request, parent) === dbPath) {
    return { query: fakeQuery, transaction: (callback) => callback({ query: fakeQuery }) };
  }
  return originalLoad.call(this, request, parent, ...rest);
};
const lib = require("../dist/lib/user-features");
require("../dist/functions/config-flags");
require("../dist/functions/feature-flags-admin");
Module._load = originalLoad;
const {
  ADMIN_AUDIT_ACTIONS,
  FEATURE_AUDIENCES,
  USER_FEATURE_NAMES,
  USER_FEATURES,
  allUserFeatures,
  parseUserFeatures,
} = require("swatchwatch-shared");

const row = (name, enabled = true, audience = "everyone", userIds = []) => ({ name, enabled, audience, userIds });
const allRows = (...args) => USER_FEATURE_NAMES.map((name) => row(name, ...args));
const context = { log() {}, error() {}, warn() {} };
const savedEnv = { ...process.env };

function request({ user, body, params = {} } = {}) {
  const headers = user ? { authorization: `Bearer dev:${user}` } : {};
  return {
    method: "GET",
    url: "http://x/api",
    params,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => {
      if (body === undefined) throw new SyntaxError("no body");
      return body;
    },
  };
}
const getFlags = (user) => routes["config-flags"].handler(request({ user }), context);
const putFeature = (name, body, user = 2) =>
  routes["feature-flags-admin-update"].handler(request({ user, body, params: { name } }), context);

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  db = {
    rows: allRows(),
    users: { 1: { role: "user" }, 2: { role: "admin" }, 3: { role: "user", suspended: true } },
    audit: [],
    statements: [],
    reads: 0,
    fail: false,
    hang: false,
  };
  lib.forgetFeatureRows();
});
afterEach(() => {
  process.env = { ...savedEnv };
});

describe("evaluateFeatures", () => {
  const user = { userId: 1, role: "user" };
  const admin = { userId: 2, role: "admin" };
  const looks = (rows, caller) => lib.evaluateFeatures(rows, caller).looks;

  it("answers every feature; a feature with no row is off", () => {
    assert.deepEqual(lib.evaluateFeatures(allRows(), null), allUserFeatures(true));
    assert.deepEqual(lib.evaluateFeatures([], null), allUserFeatures(false));
    assert.deepEqual(lib.evaluateFeatures([row("looks"), row("unheardOf")], null), { ...allUserFeatures(false), looks: true });
  });

  it("follows the audience", () => {
    for (const [audience, expected] of [
      ["everyone", [true, true, true]],
      ["admins", [false, false, true]],
      ["users", [false, true, false]],
      ["something else", [false, false, false]],
    ]) {
      const rows = [row("looks", true, audience, [1])];
      assert.deepEqual([null, user, admin].map((caller) => looks(rows, caller)), expected, audience);
    }
  });

  it("is off for everybody while disabled, whatever the audience", () => {
    for (const audience of FEATURE_AUDIENCES) assert.equal(looks([row("looks", false, audience, [1, 2])], admin), false);
  });

  it("fails closed: with a table that cannot be read every feature is off, for an admin too", () => {
    for (const caller of [null, user, admin]) assert.deepEqual(lib.evaluateFeatures(null, caller), allUserFeatures(false));
  });
});

describe("the table in memory", () => {
  it("is read once while fresh, and again within 30 s", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    await Promise.all([lib.loadFeatureRows(), lib.loadFeatureRows()]);
    await lib.loadFeatureRows();
    assert.equal(db.reads, 1);
    assert.ok(lib.FEATURE_ROWS_TTL_MS <= 30_000);
    db.rows = allRows(false);
    t.mock.timers.tick(lib.FEATURE_ROWS_TTL_MS);
    assert.equal((await lib.loadFeatureRows())[0].enabled, false);
    assert.equal(db.reads, 2);
  });

  it("a read that began before a change does not bring the old rows back", async () => {
    const old = lib.loadFeatureRows();
    lib.forgetFeatureRows();
    db.rows = allRows(false);
    const fresh = await lib.loadFeatureRows();
    await old;
    assert.equal(fresh[0].enabled, false);
    assert.equal((await lib.loadFeatureRows())[0].enabled, false);
  });
});

describe("GET /api/config/flags features", () => {
  it("answers signed out and never lets a cache keep the answer", async () => {
    const res = await getFlags();
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody.features, allUserFeatures(true));
    assert.equal("featuresUnavailable" in res.jsonBody, false);
    assert.equal(res.headers["Cache-Control"], "no-store");
  });

  it("answers for the caller", async () => {
    db.rows = [row("looks", true, "admins"), row("stats", true, "users", [1]), row("gapMap")];
    const seen = async (user) => {
      const { features } = (await getFlags(user)).jsonBody;
      return USER_FEATURE_NAMES.filter((name) => features[name]);
    };
    assert.deepEqual(await seen(), ["gapMap"]);
    assert.deepEqual(await seen(1), ["gapMap", "stats"]);
    assert.deepEqual(await seen(2), ["looks", "gapMap"]);
    assert.deepEqual(await seen(3), ["gapMap"], "a suspended account");
    assert.deepEqual(await seen(99), ["gapMap"], "an unknown account");
  });

  it("looks nobody up while the answer is the same for all", async () => {
    await getFlags(1);
    assert.equal(db.statements.some((sql) => /app_user/.test(sql)), false);
  });

  it("a database failure turns every feature off and says so, without failing the request", async () => {
    db.fail = true;
    process.env.BOTTLE_CAPTURE_ENABLED = "true";
    const res = await getFlags(1);
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody.features, allUserFeatures(false));
    assert.equal(res.jsonBody.featuresUnavailable, true);
    assert.equal(res.jsonBody.flags.bottleCapture, true, "the other flags are not affected");
  });

  it("a database that does not answer holds the request up for a few seconds at most", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    db.hang = true;
    const pending = getFlags();
    // `withCors` waits for the runtime settings first, so the lookup's own timer is not set yet.
    await new Promise(setImmediate);
    t.mock.timers.tick(lib.FEATURE_LOOKUP_TIMEOUT_MS);
    const res = await pending;
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.featuresUnavailable, true);
  });

  it("a caller who cannot be looked up gets what everyone sees, marked as no real answer", async () => {
    db.rows = [row("looks", true, "users", [1]), row("gapMap")];
    await lib.loadFeatureRows();
    db.fail = true;
    const { features, featuresUnavailable } = (await getFlags(1)).jsonBody;
    assert.deepEqual([features.looks, features.gapMap, featuresUnavailable], [false, true, true]);
  });
});

describe("the admin routes", () => {
  it("refuse signed-out and non-admin callers", async () => {
    for (const [user, status] of [[undefined, 401], [1, 403]]) {
      const list = await routes["feature-flags-admin-list"].handler(request({ user }), context);
      const update = await routes["feature-flags-admin-update"].handler(
        request({ user, body: { enabled: false }, params: { name: "looks" } }),
        context
      );
      assert.deepEqual([list.status, update.status], [status, status]);
    }
    assert.deepEqual(db.rows, allRows());
  });

  it("lists every feature, also one with no row, which is off", async () => {
    db.rows = [row("looks", true, "users", [1])];
    const { features } = (await routes["feature-flags-admin-list"].handler(request({ user: 2 }), context)).jsonBody;
    assert.deepEqual(features.map((feature) => feature.name), [...USER_FEATURE_NAMES]);
    assert.deepEqual(features[0].users, [{ userId: 1, label: "#1" }]);
    const stats = features.find((feature) => feature.name === "stats");
    assert.deepEqual(stats, { name: "stats", enabled: false, audience: "everyone", users: [], updatedAt: null, updatedBy: null });
  });

  it("a change is saved, audited and live at once on this instance", async () => {
    assert.equal((await getFlags()).jsonBody.features.looks, true);
    const res = await putFeature("looks", { enabled: false });
    assert.equal(res.status, 200);
    assert.equal(res.jsonBody.enabled, false);
    assert.equal((await getFlags()).jsonBody.features.looks, false);
    assert.deepEqual(db.audit, [
      { actor: 2, target: null, action: "feature_flag.update", changes: { feature: "looks", enabled: { from: true, to: false } } },
    ]);
  });

  it("keeps what the request leaves out, and records nothing when nothing changes", async () => {
    await putFeature("looks", { audience: "users", userIds: [2, 1, 2] });
    await putFeature("looks", { audience: "everyone" });
    assert.deepEqual(db.rows[0], row("looks", true, "everyone", [1, 2]));
    assert.equal(db.audit.length, 2);
    await putFeature("looks", { enabled: true, userIds: [1, 2] });
    assert.equal(db.audit.length, 2);
  });

  it("a list with someone whose account is gone can still be changed, and loses them", async () => {
    db.rows[0] = row("looks", true, "users", [1, 98, 99]);
    assert.equal((await putFeature("looks", { enabled: false })).status, 200);
    assert.deepEqual(db.rows[0].userIds, [1, 98, 99], "a change that sends no list leaves it alone");
    const added = await putFeature("looks", { userIds: [1, 2, 98, 99] });
    assert.equal(added.status, 200);
    assert.deepEqual(added.jsonBody.users.map((user) => user.userId), [1, 2]);

    db.rows[0] = row("looks", true, "users", [98]);
    const refused = await putFeature("looks", { userIds: [97, 98] });
    assert.equal(refused.status, 400);
    assert.match(refused.jsonBody.error, /with id 97$/);
    assert.deepEqual(db.rows[0].userIds, [98]);
  });

  it("answers 404 for a feature that does not exist", async () => {
    for (const name of ["nope", "bottleCapture", "toString"]) {
      assert.equal((await putFeature(name, { enabled: true })).status, 404, name);
    }
  });

  it("answers 400 for a body it does not understand", async () => {
    for (const body of [
      undefined, null, [], {}, { enabled: "true" }, { audience: "friends" }, { userIds: "1" }, { userIds: ["1"] },
      { userIds: [0] }, { userIds: [1.5] }, { enabled: true, name: "x" }, { userIds: Array.from({ length: 201 }, (_, i) => i + 1) },
      { userIds: [1, 99] }, // no such account
    ]) {
      assert.equal((await putFeature("looks", body)).status, 400, JSON.stringify(body));
    }
    assert.deepEqual(db.rows, allRows());
    assert.equal(db.audit.length, 0);
  });
});

describe("shared registry, migration and schema.sql", () => {
  const migration = fs.readFileSync(path.join(__dirname, "../migrations/20261231084000000_feature-flags.sql"), "utf8");
  const up = migration.split("-- Down Migration")[0];
  const schema = fs.readFileSync(path.join(__dirname, "../../../docs/schema.sql"), "utf8");
  const quoted = (sql, anchor) => {
    const start = sql.search(anchor);
    assert.ok(start >= 0, String(anchor));
    const body = sql.slice(sql.indexOf("IN (", start), sql.indexOf("))", start)).replace(/--.*$/gm, "");
    return [...body.matchAll(/'([^']+)'/g)].map((match) => match[1]).sort();
  };

  it("the audit CHECK and the audience CHECK allow exactly the shared values", () => {
    const dir = path.join(__dirname, "../migrations");
    // The last migration that sets the audit CHECK has the final say.
    const lastAudit = fs.readdirSync(dir).sort()
      .map((file) => fs.readFileSync(path.join(dir, file), "utf8").split("-- Down Migration")[0])
      .filter((sql) => /admin_audit_event_action_check\s+CHECK/.test(sql))
      .at(-1);
    for (const sql of [lastAudit, schema]) {
      assert.deepEqual(quoted(sql, /admin_audit_event_action_check\s+CHECK/), [...ADMIN_AUDIT_ACTIONS].sort());
    }
    for (const sql of [up, schema]) {
      assert.deepEqual(quoted(sql, /feature_flag_audience_check CHECK/), [...FEATURE_AUDIENCES].sort());
    }
  });

  it("seeds every feature on, but inventory mode (#533), the two colors of thermals (#1070) and storage places (#1117)", () => {
    // One migration made the table; each feature added since has its own.
    const dir = path.join(__dirname, "../migrations");
    const ups = fs.readdirSync(dir).map((file) => fs.readFileSync(path.join(dir, file), "utf8").split("-- Down Migration")[0]);
    const inserts = ups.filter((sql) => sql.includes("INSERT INTO feature_flag"));
    const seeded = inserts.flatMap((sql) => [...sql.matchAll(/\('(\w+)', (true|false)\)/g)].map((match) => [match[1], match[2]]));
    assert.deepEqual(seeded.sort(), USER_FEATURE_NAMES.map((name) => [name, String(!["inventoryMode", "multiColor", "storagePlaces"].includes(name))]).sort());
    assert.deepEqual(Object.keys(USER_FEATURES), [...USER_FEATURE_NAMES]);
  });

  it("the migrations end with every feature off, and the test script puts the seeds' state back (#1190)", () => {
    const dir = path.join(__dirname, "../migrations");
    const touches = fs.readdirSync(dir).sort().filter((file) =>
      /feature_flag/.test(fs.readFileSync(path.join(dir, file), "utf8").split("-- Down Migration")[0].replace(/--.*$/gm, ""))
    );
    const OFF = "20261231084014000_features-off.sql";
    const upOf = (file) => fs.readFileSync(path.join(dir, file), "utf8").split("-- Down Migration")[0].replace(/--.*$/gm, "");
    assert.match(upOf(OFF).replace(/\s+/g, " "), /UPDATE feature_flag SET enabled = false, updated_at = now\(\) WHERE enabled;/);
    // Every seed that creates a row on runs before it.
    const on = touches.filter((file) => /',\s*true\)/.test(upOf(file)));
    assert.ok(on.length >= 2 && on.every((file) => file < OFF), on.join(", "));
    // A feature added later brings its own row, off, and nothing switches a row on in a migration.
    for (const file of touches.filter((name) => name > OFF)) {
      assert.doesNotMatch(upOf(file), /',\s*true\)|enabled\s*=\s*true/i, file);
    }
    assert.doesNotMatch(on.map(upOf).join("") + upOf(OFF), /enabled\s*=\s*true/i);
    const script = fs.readFileSync(path.join(__dirname, "../scripts/e2e-features.cjs"), "utf8");
    const stayOff = JSON.parse(/const STAY_OFF = (\[[^\]]*\]);/.exec(script)[1]);
    assert.deepEqual(stayOff, ["inventoryMode", "multiColor", "storagePlaces"]);
    for (const name of stayOff) assert.ok(USER_FEATURE_NAMES.includes(name), name);
  });

  it("clients read an answer strictly: known names, on only for true", () => {
    assert.deepEqual(parseUserFeatures({ looks: true, stats: "true", gapMap: 1, other: true }), { ...allUserFeatures(false), looks: true });
    for (const raw of [undefined, null, "x", []]) assert.equal(parseUserFeatures(raw), null);
  });
});
