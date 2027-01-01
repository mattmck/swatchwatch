/** Runtime setting overrides: the registry, the override of process.env, and the admin endpoints. */
const { describe, it, beforeEach, afterEach, after } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// Same mocking as sources-admin.unit.test.cjs: db / jose / @azure/functions before the dist modules load.
const registeredRoutes = {};
let queryMock = async () => ({ rows: [] });
let transactionMock = async (cb) => cb({ query: async () => ({ rows: [] }) });

const mockModules = {};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  for (const key of Object.keys(mockModules)) {
    if (request === key || request.endsWith(key)) return key;
  }
  return originalResolve.call(this, request, parent, ...rest);
};
const dbMock = {
  query: (...args) => queryMock(...args),
  transaction: (...args) => transactionMock(...args),
  getPool: () => ({}),
  closePool: async () => {},
};
mockModules["@azure/functions"] = {
  app: { http: (name, opts) => { registeredRoutes[name] = opts; } },
};
mockModules["jose"] = {
  createRemoteJWKSet: () => () => {},
  jwtVerify: async () => { throw new Error("invalid JWT"); },
};
mockModules["../lib/db"] = dbMock;
mockModules["./db"] = dbMock;
for (const [id, exports] of Object.entries(mockModules)) {
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

// The deployed values are read when the module loads: one deployed flag, the rest unset.
const SETTING_KEYS = [
  "SHAREABLE_WISHLIST_ENABLED",
  "SHAREABLE_LOOKS_ENABLED",
  "BOTTLE_CAPTURE_ENABLED",
  "CATALOG_REFRESH_ENABLED",
  "CAPTURE_FRAMES_PER_HOUR",
  "HEX_DETECTION_CONCURRENCY",
  "BARCODE_PROMOTION_MIN_USERS",
];
const envBefore = {};
for (const key of [...SETTING_KEYS, "AUTH_DEV_BYPASS", "WEBSITE_INSTANCE_ID", "WEBSITE_HOSTNAME"]) {
  envBefore[key] = process.env[key];
  delete process.env[key];
}
process.env.CATALOG_REFRESH_ENABLED = "true";

const {
  RUNTIME_SETTINGS,
  RUNTIME_SETTINGS_REFRESH_MS,
  applyRuntimeOverrides,
  findRuntimeSetting,
  normalizeRuntimeSettingValue,
  refreshRuntimeSettings,
  resetRuntimeSettingsRefreshForTests,
  runtimeIntegerSetting,
} = require("../dist/lib/runtime-settings");
const { FEATURE_FLAGS, isFeatureEnabled } = require("../dist/lib/feature-flags");
const { promotionMinUsers } = require("../dist/lib/barcodes-admin");
require("../dist/functions/settings-admin");

after(() => {
  Module._resolveFilename = originalResolve;
  for (const id of Object.keys(mockModules)) delete require.cache[id];
  for (const [key, value] of Object.entries(envBefore)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const ADMIN = 2;
const OTHER = 10;
const warn = console.warn;

beforeEach(() => {
  process.env.AUTH_DEV_BYPASS = "true";
  queryMock = async () => ({ rows: [] });
  transactionMock = async (cb) => cb({ query: async () => ({ rows: [] }) });
  applyRuntimeOverrides(new Map());
  resetRuntimeSettingsRefreshForTests({ enabled: true });
});
afterEach(() => {
  console.warn = warn;
});

const overrideRows = (values) => ({
  rows: Object.entries(values).map(([key, value]) => ({ setting_key: `runtime:${key}`, setting_value: value, updatedAt: "2026-12-28T10:00:00.000Z", updatedBy: "admin@test.dev" })),
});

describe("the list of runtime settings", () => {
  it("covers every feature flag except the per-app one and the one that opens the beta", () => {
    const deployedOnly = ["backgroundFunctionsDisabled", "openSignUp"];
    const keys = new Set(RUNTIME_SETTINGS.map((setting) => setting.key));
    // User-facing features (Looks, Photo Match, ...) are not among these: they are rows, switched on the Features tab.
    for (const [name, flag] of Object.entries(FEATURE_FLAGS)) {
      assert.equal(keys.has(flag.env), !deployedOnly.includes(name), flag.env);
    }
  });

  it("holds no secret, endpoint, auth or startup-only setting", () => {
    for (const { key } of RUNTIME_SETTINGS) {
      assert.doesNotMatch(key, /KEY|SECRET|PASSWORD|TOKEN|CONNECTION|ENDPOINT|AUTH|^PG|SCHEDULE|CORS|DEPLOYMENT|^AZURE|^WEBSITE|BYPASS/, key);
    }
    for (const key of ["AUTH_DEV_BYPASS", "IMAGE_PROXY_SIGNING_KEY", "PGPASSWORD", "BACKGROUND_FUNCTIONS_DISABLED", "PATH"]) {
      assert.equal(findRuntimeSetting(key), undefined, key);
    }
  });

  it("gives every setting a unique name, a default inside its range and a description", () => {
    assert.equal(new Set(RUNTIME_SETTINGS.map((setting) => setting.key)).size, RUNTIME_SETTINGS.length);
    for (const setting of RUNTIME_SETTINGS) {
      assert.ok(setting.label && setting.description, setting.key);
      assert.deepEqual(normalizeRuntimeSettingValue(setting, setting.defaultValue), { value: setting.defaultValue }, setting.key);
    }
  });
});

describe("normalizeRuntimeSettingValue", () => {
  const flag = findRuntimeSetting("SHAREABLE_LOOKS_ENABLED");
  const frames = findRuntimeSetting("CAPTURE_FRAMES_PER_HOUR");

  it("accepts only true and false for a flag", () => {
    assert.deepEqual(normalizeRuntimeSettingValue(flag, true), { value: "true" });
    assert.deepEqual(normalizeRuntimeSettingValue(flag, "false"), { value: "false" });
    for (const raw of ["1", "yes", "TRUE", "", null, undefined, 1, {}]) {
      assert.ok("error" in normalizeRuntimeSettingValue(flag, raw), JSON.stringify(raw));
    }
  });

  it("accepts only a whole number inside the range for an integer", () => {
    assert.deepEqual(normalizeRuntimeSettingValue(frames, "0"), { value: "0" });
    assert.deepEqual(normalizeRuntimeSettingValue(frames, 100000), { value: "100000" });
    assert.deepEqual(normalizeRuntimeSettingValue(frames, " 0300 "), { value: "300" });
    for (const raw of ["100001", "-1", "1.5", "1e3", "", "abc", null, true, 2.5, Number.NaN]) {
      assert.ok("error" in normalizeRuntimeSettingValue(frames, raw), JSON.stringify(raw));
    }
    assert.ok("error" in normalizeRuntimeSettingValue(findRuntimeSetting("HEX_DETECTION_CONCURRENCY"), "0"));
  });
});

describe("applyRuntimeOverrides", () => {
  it("replaces a setting, and puts the deployed value back when the override goes", () => {
    const env = { CATALOG_REFRESH_ENABLED: "true", UNRELATED: "kept" };
    applyRuntimeOverrides(new Map([["CATALOG_REFRESH_ENABLED", "false"], ["CAPTURE_FRAMES_PER_HOUR", "50"]]), env);
    assert.equal(env.CATALOG_REFRESH_ENABLED, "false");
    assert.equal(env.CAPTURE_FRAMES_PER_HOUR, "50");
    assert.equal(isFeatureEnabled("catalogRefresh", env), false);

    applyRuntimeOverrides(new Map(), env);
    assert.equal(env.CATALOG_REFRESH_ENABLED, "true");
    assert.equal("CAPTURE_FRAMES_PER_HOUR" in env, false);
    assert.equal(env.UNRELATED, "kept");
  });

  it("ignores an unknown setting and a value that is not valid", () => {
    const env = {};
    applyRuntimeOverrides(
      new Map([["AUTH_DEV_BYPASS", "true"], ["PGHOST", "evil"], ["CAPTURE_FRAMES_PER_HOUR", "lots"], ["SHAREABLE_LOOKS_ENABLED", { on: true }]]),
      env
    );
    // Only the setting the deploy set is written: nothing an override named gets through.
    assert.deepEqual(env, { CATALOG_REFRESH_ENABLED: "true" });
  });
});

describe("refreshRuntimeSettings", () => {
  it("loads the overrides once per refresh time and applies them to process.env", async () => {
    let loads = 0;
    queryMock = async (sql, params) => {
      loads += 1;
      assert.match(sql, /FROM app_settings WHERE setting_key LIKE \$1/);
      assert.deepEqual(params, ["runtime:%"]);
      return overrideRows({ SHAREABLE_LOOKS_ENABLED: "true", CATALOG_REFRESH_ENABLED: "false" });
    };
    await refreshRuntimeSettings();
    await refreshRuntimeSettings();
    assert.equal(loads, 1);
    assert.equal(isFeatureEnabled("shareableLooks"), true);
    assert.equal(isFeatureEnabled("catalogRefresh"), false);
    assert.ok(RUNTIME_SETTINGS_REFRESH_MS <= 60_000);

    queryMock = async () => ({ rows: [] });
    await refreshRuntimeSettings({ force: true });
    assert.equal(isFeatureEnabled("shareableLooks"), false);
    assert.equal(isFeatureEnabled("catalogRefresh"), true);
  });

  it("keeps the overrides it has when the database cannot be read", async () => {
    queryMock = async () => overrideRows({ SHAREABLE_LOOKS_ENABLED: "true" });
    await refreshRuntimeSettings();
    console.warn = () => {};
    queryMock = async () => {
      throw new Error("connection refused");
    };
    await refreshRuntimeSettings({ force: true });
    assert.equal(isFeatureEnabled("shareableLooks"), true);
  });

  it("asks nothing until the app's entry point has turned loading on", async () => {
    resetRuntimeSettingsRefreshForTests({ enabled: false });
    queryMock = async () => {
      throw new Error("must not be called");
    };
    await refreshRuntimeSettings();
    await refreshRuntimeSettings({ force: true });
  });

  it("is turned on by src/index.ts and nowhere else", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const src = path.join(__dirname, "../src");
    const callers = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\benableRuntimeSettings\(\)/.test(fs.readFileSync(full, "utf8"))) callers.push(path.relative(src, full));
      }
    };
    walk(src);
    assert.deepEqual(callers.sort(), ["index.ts", "lib/runtime-settings.ts"]);
  });

  it("skips a row that is not an override", async () => {
    queryMock = async () => ({ rows: [{ id: "5", brand: "ILNP" }, { setting_key: "ingestion", setting_value: {} }, { setting_key: "runtime:SHAREABLE_LOOKS_ENABLED", setting_value: "true" }] });
    await refreshRuntimeSettings();
    assert.equal(isFeatureEnabled("shareableLooks"), true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Handlers
// ═══════════════════════════════════════════════════════════════════════════

function fakeContext() {
  return { log() {}, warn() {}, error() {}, invocationId: "test-invocation" };
}
function fakeRequest({ method = "GET", headers = {}, params = {}, body }) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    method,
    url: "http://localhost/api/settings-admin",
    params,
    headers: { get: (name) => h.get(name.toLowerCase()) ?? null },
    json: async () => {
      if (body === undefined) throw new Error("no body");
      return body;
    },
  };
}
function authedQuery(handler) {
  return async (sql, params) => {
    if (/SELECT user_id, external_id, email/.test(sql)) {
      const id = params[0];
      return {
        rows: [{ user_id: id, external_id: `ext-${id}`, email: `u${id}@test.dev`, role: id === ADMIN ? "admin" : "user", suspended: false }],
      };
    }
    return handler(sql, params);
  };
}
function call(route, { as = ADMIN, ...rest } = {}) {
  const headers = as === null ? {} : { authorization: `Bearer dev:${as}` };
  return registeredRoutes[route].handler(fakeRequest({ ...rest, headers }), fakeContext());
}
/** Records the statements of the write transaction; the FOR UPDATE select returns `stored`. */
function txRecorder(stored) {
  const statements = [];
  transactionMock = async (cb) =>
    cb({
      query: async (sql, params) => {
        statements.push({ sql, params });
        if (/FOR UPDATE/.test(sql)) return { rows: stored === undefined ? [] : [{ setting_value: stored }] };
        return { rows: [], rowCount: stored === undefined ? 0 : 1 };
      },
    });
  return statements;
}
const audits = (statements) => statements.filter((s) => /INSERT INTO admin_audit_event/.test(s.sql));

describe("BARCODE_PROMOTION_MIN_USERS (#1159)", () => {
  const KEY = "BARCODE_PROMOTION_MIN_USERS";
  const setting = findRuntimeSetting(KEY);

  it("is off by default and takes 0 or a whole number from 2 to 1000", () => {
    assert.equal(setting.defaultValue, "0");
    assert.equal(promotionMinUsers({}), null);
    for (const raw of ["0", 0, "2", 3, " 1000 "]) {
      assert.deepEqual(normalizeRuntimeSettingValue(setting, raw), { value: String(raw).trim() });
    }
    for (const raw of ["1", 1, "-1", "2.5", "1001", "", "three", "true", true, null, "4006381333931"]) {
      assert.deepEqual(normalizeRuntimeSettingValue(setting, raw), { error: `${KEY} must be 0 (off) or a whole number from 2 to 1000` }, JSON.stringify(raw));
    }
  });

  it("uses the override, else the deployed value, else 0, without a restart", async () => {
    queryMock = async () => overrideRows({ [KEY]: "3" });
    await refreshRuntimeSettings({ force: true });
    assert.equal(promotionMinUsers(), 3);

    queryMock = async () => overrideRows({ [KEY]: "0" });
    await refreshRuntimeSettings({ force: true });
    assert.equal(promotionMinUsers(), null);

    queryMock = async () => ({ rows: [] });
    await refreshRuntimeSettings({ force: true });
    assert.equal(promotionMinUsers(), null);

    assert.equal(promotionMinUsers({ [KEY]: "5" }), 5, "the deployed value applies when nothing overrides it");
    assert.equal(runtimeIntegerSetting(KEY, { [KEY]: "1" }), 0, "a deployed value that is not valid is off");
  });

  it("reads a stored override that is not valid as off, even where the deploy switched it on", () => {
    for (const stored of ["1", "lots", "-3", "2.5", 5000, true, null, { users: 3 }]) {
      const env = { [KEY]: "3" };
      applyRuntimeOverrides(new Map([[KEY, stored]]), env);
      assert.equal(env[KEY], "0", JSON.stringify(stored));
      assert.equal(promotionMinUsers(env), null, JSON.stringify(stored));
    }
  });

  it("is listed with its range, and an override that is not valid is shown as 0", async () => {
    queryMock = authedQuery(async () => overrideRows({ [KEY]: "lots" }));
    const { label, description, ...listed } = (await call("settings-admin-list")).jsonBody.settings.find((entry) => entry.key === KEY);
    assert.match(label, /people needed/);
    assert.match(description, /admin still approves each code by hand/);
    assert.deepEqual(listed, {
      key: KEY,
      group: "features",
      type: "integer",
      min: 0,
      max: 1000,
      minWhenOn: 2,
      defaultValue: "0",
      deployedValue: null,
      overrideValue: "0",
      effectiveValue: "0",
      quotedByPrivacyPolicy: false,
      updatedAt: "2026-12-28T10:00:00.000Z",
      updatedBy: "admin@test.dev",
    });
  });

  it("refuses 1 and saves 3 with who changed it", async () => {
    const statements = txRecorder(undefined);
    queryMock = authedQuery(async () => ({ rows: [] }));
    const put = (value) => call("settings-admin-item", { method: "PUT", params: { key: KEY }, body: { value } });
    assert.equal((await put("1")).status, 400);
    assert.equal(statements.length, 0);

    assert.equal((await put("3")).status, 200);
    const [audit] = audits(statements);
    assert.deepEqual(audit.params.slice(0, 2), [ADMIN, "setting.override"]);
    assert.deepEqual(JSON.parse(audit.params[2]), { setting: KEY, value: { from: null, to: "3" } });
  });

  it("records the 0 that a damaged override gave when it is replaced or removed", async () => {
    queryMock = authedQuery(async () => ({ rows: [] }));
    const recorded = async (request) => {
      const statements = txRecorder("lots");
      assert.equal((await call("settings-admin-item", { params: { key: KEY }, ...request })).status, 200);
      return audits(statements).map(({ params }) => [params[1], JSON.parse(params[2]).value]);
    };
    assert.deepEqual(await recorded({ method: "PUT", body: { value: "3" } }), [["setting.override", { from: "0", to: "3" }]]);
    assert.deepEqual(await recorded({ method: "DELETE" }), [["setting.reset", { from: "0", to: null }]]);
  });
});

describe("settings-admin routes", () => {
  it("registers the methods, with OPTIONS", () => {
    assert.deepEqual(registeredRoutes["settings-admin-list"].methods, ["GET", "OPTIONS"]);
    assert.deepEqual(registeredRoutes["settings-admin-item"].methods, ["PUT", "DELETE", "OPTIONS"]);
    assert.equal(registeredRoutes["settings-admin-item"].route, "settings-admin/{key}");
  });

  it("refuses a caller who is not signed in or not an admin, and writes nothing", async () => {
    const statements = txRecorder(undefined);
    queryMock = authedQuery(async () => ({ rows: [] }));
    for (const as of [null, OTHER]) {
      const expected = as === null ? 401 : 403;
      assert.equal((await call("settings-admin-list", { as })).status, expected);
      assert.equal((await call("settings-admin-item", { as, method: "PUT", params: { key: "SHAREABLE_LOOKS_ENABLED" }, body: { value: "true" } })).status, expected);
      assert.equal((await call("settings-admin-item", { as, method: "DELETE", params: { key: "SHAREABLE_LOOKS_ENABLED" } })).status, expected);
    }
    assert.equal(statements.length, 0);
    assert.equal(isFeatureEnabled("shareableLooks"), false);
  });

  it("lists every setting with its deployed value, override and effective value", async () => {
    queryMock = authedQuery(async () => overrideRows({ CAPTURE_FRAMES_PER_HOUR: "50", CATALOG_REFRESH_ENABLED: "false" }));
    const response = await call("settings-admin-list");
    assert.equal(response.status, 200);
    assert.equal(response.jsonBody.refreshSeconds, 30);
    assert.equal(response.jsonBody.settings.length, RUNTIME_SETTINGS.length);
    const byKey = Object.fromEntries(response.jsonBody.settings.map((setting) => [setting.key, setting]));

    assert.deepEqual(
      { ...byKey.CAPTURE_FRAMES_PER_HOUR, label: undefined, description: undefined },
      {
        key: "CAPTURE_FRAMES_PER_HOUR",
        label: undefined,
        description: undefined,
        group: "capture",
        type: "integer",
        min: 0,
        max: 100000,
        defaultValue: "300",
        deployedValue: null,
        overrideValue: "50",
        effectiveValue: "50",
        quotedByPrivacyPolicy: false,
        updatedAt: "2026-12-28T10:00:00.000Z",
        updatedBy: "admin@test.dev",
      }
    );
    assert.equal(byKey.CATALOG_REFRESH_ENABLED.deployedValue, "true");
    assert.equal(byKey.CATALOG_REFRESH_ENABLED.effectiveValue, "false");
    assert.equal(byKey.SHAREABLE_LOOKS_ENABLED.effectiveValue, "false");
    assert.equal(byKey.SHAREABLE_LOOKS_ENABLED.overrideValue, null);
    assert.equal(byKey.SHAREABLE_LOOKS_ENABLED.updatedBy, null);
    assert.equal(byKey.SHAREABLE_LOOKS_ENABLED.quotedByPrivacyPolicy, true);
    assert.equal(byKey.HEX_DETECTION_CONCURRENCY.effectiveValue, "4");
  });

  it("refuses a setting outside the list and a value that is not valid", async () => {
    const statements = txRecorder(undefined);
    queryMock = authedQuery(async () => ({ rows: [] }));
    for (const key of ["AUTH_DEV_BYPASS", "IMAGE_PROXY_SIGNING_KEY", "nope"]) {
      assert.equal((await call("settings-admin-item", { method: "PUT", params: { key }, body: { value: "true" } })).status, 404, key);
      assert.equal((await call("settings-admin-item", { method: "DELETE", params: { key } })).status, 404, key);
    }
    const put = (body) => call("settings-admin-item", { method: "PUT", params: { key: "CAPTURE_FRAMES_PER_HOUR" }, body });
    for (const body of [undefined, null, [], {}, { value: "many" }, { value: "100001" }, { value: -1 }]) {
      assert.equal((await put(body)).status, 400, JSON.stringify(body));
    }
    assert.equal(statements.length, 0);
  });

  it("saves an override, records who changed it and uses it at once", async () => {
    const statements = txRecorder(undefined);
    let stored = {};
    queryMock = authedQuery(async () => overrideRows(stored));
    transactionMock = ((inner) => async (cb) => {
      const result = await inner(cb);
      stored = { SHAREABLE_LOOKS_ENABLED: "true" };
      return result;
    })(transactionMock);

    const response = await call("settings-admin-item", { method: "PUT", params: { key: "SHAREABLE_LOOKS_ENABLED" }, body: { value: true } });

    assert.equal(response.status, 200);
    const upsert = statements.find((s) => /INSERT INTO app_settings/.test(s.sql));
    assert.deepEqual(upsert.params.slice(0, 2), ["runtime:SHAREABLE_LOOKS_ENABLED", "true"]);
    assert.equal(upsert.params[3], ADMIN);
    const [audit] = audits(statements);
    assert.equal(audit.params[0], ADMIN);
    assert.equal(audit.params[1], "setting.override");
    assert.deepEqual(JSON.parse(audit.params[2]), { setting: "SHAREABLE_LOOKS_ENABLED", value: { from: null, to: "true" } });
    assert.equal(response.jsonBody.settings.find((s) => s.key === "SHAREABLE_LOOKS_ENABLED").effectiveValue, "true");
    assert.equal(isFeatureEnabled("shareableLooks"), true);
  });

  it("records nothing when the saved value is the one already stored", async () => {
    const statements = txRecorder("50");
    queryMock = authedQuery(async () => overrideRows({ CAPTURE_FRAMES_PER_HOUR: "50" }));
    const response = await call("settings-admin-item", { method: "PUT", params: { key: "CAPTURE_FRAMES_PER_HOUR" }, body: { value: "50" } });
    assert.equal(response.status, 200);
    assert.equal(audits(statements).length, 0);
  });

  it("removes an override and records it; removing none records nothing", async () => {
    let statements = txRecorder("false");
    queryMock = authedQuery(async () => ({ rows: [] }));
    const response = await call("settings-admin-item", { method: "DELETE", params: { key: "CATALOG_REFRESH_ENABLED" } });
    assert.equal(response.status, 200);
    assert.deepEqual(statements.find((s) => /DELETE FROM app_settings/.test(s.sql)).params, ["runtime:CATALOG_REFRESH_ENABLED"]);
    const [audit] = audits(statements);
    assert.equal(audit.params[1], "setting.reset");
    assert.deepEqual(JSON.parse(audit.params[2]), { setting: "CATALOG_REFRESH_ENABLED", value: { from: "false", to: null } });
    assert.equal(response.jsonBody.settings.find((s) => s.key === "CATALOG_REFRESH_ENABLED").effectiveValue, "true");

    statements = txRecorder(undefined);
    assert.equal((await call("settings-admin-item", { method: "DELETE", params: { key: "CATALOG_REFRESH_ENABLED" } })).status, 200);
    assert.equal(audits(statements).length, 0);
  });
});
