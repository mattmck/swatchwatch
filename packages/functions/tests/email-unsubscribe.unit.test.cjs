/**
 * Unsubscribe from optional email (#1081) unit tests. No database: the handler loads from dist/ with
 * `@azure/functions`, `../lib/db` and `../lib/telemetry` swapped via require interception.
 */
const { describe, it, beforeEach, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");

delete process.env.EMAIL_ENABLED;

const TOKEN = "0123456789abcdef0123456789abcdef";
const OTHER_TOKEN = "fedcba9876543210fedcba9876543210";
const UNKNOWN_TOKEN = "a".repeat(32);

let rows;
let sqlCalls;
let events;
let failure;
let registration;

const preference = () => ({
  email: "angela@test.dev",
  displayName: "Angela",
  welcome: true,
  newsletter: true,
  source: "first_sign_in",
  updatedAt: "2026-12-01T00:00:00Z",
});

async function fakeQuery(sql, params = []) {
  const text = String(sql).replace(/\s+/g, " ").trim();
  sqlCalls.push({ sql: text, params });
  if (failure) throw failure;
  assert.match(text, /^UPDATE user_email_preference SET .* WHERE unsubscribe_token = \$1$/);
  const row = rows.get(params[0]);
  if (!row) return { rows: [], rowCount: 0 };
  if (/welcome_opt_in = false/.test(text)) row.welcome = false;
  if (/newsletter_opt_in = false/.test(text)) row.newsletter = false;
  if (/source = 'unsubscribe'/.test(text)) row.source = "unsubscribe";
  if (/updated_at = now\(\)/.test(text)) row.updatedAt = "now";
  return { rows: [], rowCount: 1 };
}

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "@azure/functions") {
    return { app: { http: (name, options) => { registration = { name, ...options }; } } };
  }
  if (request === "../lib/db") return { query: fakeQuery };
  if (request === "../lib/telemetry") {
    return { trackEvent: (name, properties) => events.push({ name, properties }), trackException: () => {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};
after(() => { Module._load = originalLoad; });

events = [];
const { unsubscribeFromEmail } = require(path.resolve(__dirname, "../dist/functions/email-unsubscribe.js"));

const context = { invocationId: "invocation-1", log() {}, warn() {}, error() {} };

/** One call of the registered route, as a mail app or the page makes it: no `Origin` unless given. */
async function post({ authorization, token, headers = {} } = {}) {
  let bodyRead = false;
  const read = async () => {
    bodyRead = true;
    return "List-Unsubscribe=One-Click";
  };
  const response = await registration.handler(
    {
      method: "POST",
      url: "http://localhost/api/email/unsubscribe",
      headers: new Headers({
        "content-type": "application/x-www-form-urlencoded",
        ...(authorization === undefined ? {} : { authorization }),
        ...headers,
      }),
      query: new URLSearchParams(token === undefined ? {} : { token }),
      params: {},
      text: read,
      json: read,
      formData: read,
      arrayBuffer: read,
      blob: read,
      get body() {
        bodyRead = true;
        return null;
      },
    },
    context
  );
  assert.equal(bodyRead, false, "the body is never read");
  assert.equal(new Headers(response.headers).get("cache-control"), "no-store");
  assert.doesNotMatch(JSON.stringify(response.jsonBody ?? null), /angela/i, "no address or name");
  return response;
}

const header = (token) => ({ authorization: `Share ${token}` });

const assertOff = (token) => {
  const row = rows.get(token);
  assert.deepEqual([row.welcome, row.newsletter, row.source, row.updatedAt], [false, false, "unsubscribe", "now"]);
  // The record of what the person agreed to, and when, stays.
  assert.ok(sqlCalls.length > 0);
  for (const { sql } of sqlCalls) assert.doesNotMatch(sql, /decided_at|wording_version/i);
};

beforeEach(() => {
  rows = new Map([[TOKEN, preference()], [OTHER_TOKEN, preference()]]);
  sqlCalls = [];
  events = [];
  failure = null;
});

describe("POST /api/email/unsubscribe", () => {
  it("is a POST route that answers preflights", () => {
    assert.equal(registration.route, "email/unsubscribe");
    assert.deepEqual(registration.methods, ["POST", "OPTIONS"]);
  });

  it("turns both choices off for the token in the header, and again", async () => {
    for (let call = 0; call < 2; call += 1) {
      const response = await post(header(TOKEN));
      assert.equal(response.status, 200);
      assert.deepEqual(response.jsonBody, { unsubscribed: true });
    }
    assertOff(TOKEN);
    assert.equal(rows.get(OTHER_TOKEN).welcome, true);
    assert.equal(sqlCalls.length, 2, "one statement each");
    assert.deepEqual(events, [
      { name: "email.unsubscribed", properties: { via: "page" } },
      { name: "email.unsubscribed", properties: { via: "page" } },
    ]);
  });

  it("tells the page that a token is unknown", async () => {
    const response = await post(header(UNKNOWN_TOKEN));
    assert.equal(response.status, 404);
    assert.equal(response.jsonBody.code, "unknown_token");
    assert.deepEqual(events, []);
  });

  it("answers a mail app the same for a known and an unknown token", async () => {
    const known = await post({ token: TOKEN });
    const unknown = await post({ token: UNKNOWN_TOKEN });
    for (const response of [known, unknown]) {
      assert.equal(response.status, 200);
      assert.deepEqual(response.jsonBody, { unsubscribed: true });
    }
    assertOff(TOKEN);
    assert.deepEqual(events, [{ name: "email.unsubscribed", properties: { via: "one_click" } }]);
  });

  it("takes the header's token when there is one in the address too", async () => {
    const response = await post({ ...header(TOKEN), token: OTHER_TOKEN });
    assert.equal(response.status, 200);
    assertOff(TOKEN);
    assert.equal(rows.get(OTHER_TOKEN).welcome, true);
    assert.equal((await post({ ...header(UNKNOWN_TOKEN), token: OTHER_TOKEN })).status, 404);
    assert.equal(rows.get(OTHER_TOKEN).welcome, true);
  });

  it("refuses a malformed token without asking the database", async () => {
    for (const token of ["abc", TOKEN.toUpperCase(), `${TOKEN}0`, TOKEN.slice(1), "g".repeat(32), "a\u0000b"]) {
      if (!token.includes("\u0000")) {
        const page = await post(header(token));
        assert.equal(page.status, 404, token);
        assert.equal(page.jsonBody.code, "unknown_token", token);
      }
      const mailApp = await post({ token });
      assert.equal(mailApp.status, 200, token);
      assert.deepEqual(mailApp.jsonBody, { unsubscribed: true }, token);
    }
    assert.equal(sqlCalls.length, 0);
    assert.deepEqual(events, []);
  });

  it("answers 400 without a token", async () => {
    for (const call of [{}, { token: "" }, { authorization: "Share " }, { authorization: `Bearer ${TOKEN}` }]) {
      assert.equal((await post(call)).status, 400, JSON.stringify(call));
    }
    assert.equal(sqlCalls.length, 0);
  });

  it("answers 500 both ways when the database fails", async () => {
    failure = new Error("connection to angela@test.dev lost");
    for (const call of [header(TOKEN), { token: TOKEN }]) {
      const response = await post(call);
      assert.equal(response.status, 500);
      assert.equal(response.jsonBody.requestId, "invocation-1");
    }
    assert.deepEqual(events, []);
  });

  it("answers a caller from a web origin with CORS headers, and its preflight without the database", async () => {
    const origin = "http://localhost:3000";
    const response = await post({ ...header(TOKEN), headers: { origin } });
    assert.equal(new Headers(response.headers).get("access-control-allow-origin"), origin);
    sqlCalls = [];
    const preflight = await registration.handler({ method: "OPTIONS", headers: new Headers({ origin }) }, context);
    assert.equal(preflight.status, 204);
    assert.equal(sqlCalls.length, 0);
  });

  it("is loaded by the app", () => {
    const index = require("node:fs").readFileSync(path.resolve(__dirname, "../src/index.ts"), "utf8");
    assert.match(index, /functions\/email-unsubscribe/);
    assert.equal(typeof unsubscribeFromEmail, "function");
  });
});
