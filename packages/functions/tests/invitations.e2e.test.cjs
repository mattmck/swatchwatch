/**
 * The invite list (#1177) against a real, migrated Postgres: only an invited, proven address may start an
 * account, an account that exists is never affected, and only an admin can read or change the list. The
 * compiled handlers run in this process with real RS256 tokens, as in account-start.e2e. No Functions
 * host is needed. Every case skips without a database unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/invitations.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { inspect } = require("node:util");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const EXTERNAL_ID_PREFIX = `e2e-invites-${RUN_ID}`;
const CLIENT_ID = "e2e-client";
const ISSUER = "https://e2etenant.ciamlogin.com/e2e/v2.0";
const JWKS_URI = "https://e2etenant.ciamlogin.com/keys";

// Same rule as the other suites: PG* from the environment, missing values from local.settings.json.
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "local.settings.json"), "utf8")).Values ?? {};
} catch {
  // No local settings: the environment has to name the database.
}
for (const key of ["PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD"]) {
  if (!process.env[key] && settings[key]) process.env[key] = settings[key];
}
process.env.AZURE_AD_B2C_TENANT = "e2etenant";
process.env.AZURE_AD_B2C_CLIENT_ID = CLIENT_ID;
delete process.env.OPEN_SIGN_UP_ENABLED;
delete process.env.AUTH_DEV_BYPASS;
delete process.env.REDIS_URL;
delete process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
delete process.env.EMAIL_ENABLED;

const routes = {};
const functionsMock = { app: { http: (name, options) => (routes[name] = options), storageQueue() {}, timer() {} } };
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === "@azure/functions" ? request : originalResolve.call(this, request, ...rest);
};
require.cache["@azure/functions"] = { id: "@azure/functions", filename: "@azure/functions", loaded: true, exports: functionsMock };
require("../dist/functions/account");
require("../dist/functions/auth");
require("../dist/functions/invitations-admin");
const db = require("../dist/lib/db");

const telemetry = require("../dist/lib/telemetry");

/** Everything the code logged or sent as telemetry in the current test. */
let written = [];
const write = (...args) => written.push(inspect(args, { depth: 6, showHidden: true }));
telemetry.trackEvent = write;
telemetry.trackException = write;
const context = { log: write, warn: write, error: write, invocationId: "e2e" };
beforeEach(() => {
  written = [];
  delete process.env.EMAIL_ENABLED;
  delete process.env.OPEN_SIGN_UP_ENABLED;
});
const realFetch = globalThis.fetch;
let jose;
let key;
let unavailable = null;

before(async () => {
  jose = await import("jose");
  const pair = await jose.generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await jose.exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  globalThis.fetch = async (url, init) => {
    const href = String(url?.href ?? url);
    if (href.includes("/.well-known/openid-configuration")) return Response.json({ issuer: ISSUER, jwks_uri: JWKS_URI });
    if (href === JWKS_URI) return Response.json({ keys: [jwk] });
    return realFetch(url, init);
  };
  try {
    if (!process.env.PGHOST) throw new Error("PGHOST is not set");
    await db.query("SELECT 1 FROM user_external_identities LIMIT 1");
  } catch (error) {
    unavailable = `Postgres is not available (${error.message})`;
  }
});

after(async () => {
  if (!unavailable) {
    await db.query(`DELETE FROM app_user WHERE external_id LIKE $1`, [`${EXTERNAL_ID_PREFIX}%`]);
    await db.query(`DELETE FROM beta_invitation WHERE email LIKE $1`, [`${EXTERNAL_ID_PREFIX}%`]);
  }
  await db.closePool();
  globalThis.fetch = realFetch;
});

/** A test that skips, or fails in CI, without a database. */
function dbTest(name, run) {
  test(name, async (t) => {
    if (unavailable) {
      if (REQUIRE_HOST) assert.fail(unavailable);
      return t.skip(unavailable);
    }
    return run(t);
  });
}

/** One person's sign-in; every `token()` is a newly issued one, as a silent renewal gives. */
function person(label) {
  const externalId = `${EXTERNAL_ID_PREFIX}-${label}`;
  const email = `${externalId}@example.com`;
  let issued = Math.floor(Date.now() / 1000) - 600;
  const token = (claims = {}) =>
    new jose.SignJWT({ oid: externalId, email, preferred_username: email, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(ISSUER)
      .setAudience(CLIENT_ID)
      .setIssuedAt((issued += 60))
      .setExpirationTime("1h")
      .sign(key);
  return { externalId, email, token };
}

async function call(token, method, body, route = "account", params = {}) {
  const response = await routes[route].handler(
    {
      method,
      url: "http://localhost/api/account",
      headers: new Headers({ authorization: `Bearer ${token}` }),
      params,
      query: new URLSearchParams(),
      json: async () => body,
    },
    context
  );
  return { status: response.status, body: response.jsonBody };
}

const start = (token) => call(token, "POST", { displayName: "Ada" });
const admin = person("admin");
const adminToken = () => admin.token({ roles: ["admin"] });
const list = async (token) => call(token, "GET", undefined, "invitations-admin");
const invite = async (...emails) => call(await adminToken(), "POST", { emails }, "invitations-admin");
const entry = async (email) => (await list(await adminToken())).body.invitations.find((i) => i.email === email);
const accounts = async ({ externalId }) =>
  (await db.query(`SELECT user_id FROM app_user WHERE external_id = $1`, [externalId])).rows.length;

// First: the cases below need the admin's account.
dbTest("an admin needs no invitation", async () => {
  assert.equal((await start(await adminToken())).status, 200);
});

dbTest("only an invited address can start an account, and it is told before it is asked for a name", async () => {
  const ada = person("ada");
  const refused = await call(await ada.token(), "GET");
  assert.equal(refused.status, 401);
  assert.equal(refused.body.code, "no_account");
  assert.equal(refused.body.invited, false);
  const start1 = await start(await ada.token());
  assert.equal(start1.status, 403);
  assert.equal(start1.body.code, "not_invited");
  assert.equal(await accounts(ada), 0);
  assert.doesNotMatch(written.join("\n"), /@example\.com/i, "the address is in no log or telemetry");

  assert.equal((await invite(ada.email.toUpperCase())).status, 200);
  assert.equal("invited" in (await call(await ada.token(), "GET")).body, false);
  assert.equal((await start(await ada.token())).status, 200);
  assert.equal((await entry(ada.email)).joined, true);
});

dbTest("an invited address that the sign-in does not prove is refused", async () => {
  const eve = person("eve");
  await invite(eve.email);
  const claims = { idp: "facebook.com" };
  assert.equal((await call(await eve.token(claims), "GET")).body.invited, false);
  assert.equal((await start(await eve.token(claims))).body.code, "not_invited");
  assert.equal((await start(await eve.token({ preferred_username: "x@example.com" }))).body.code, "not_invited");
  assert.equal(await accounts(eve), 0);
});

dbTest("taking someone off the list stops a new account, not the one they have", async () => {
  const bo = person("bo");
  await invite(bo.email);
  assert.equal((await start(await bo.token())).status, 200);
  const { invitationId } = await entry(bo.email);
  const id = String(invitationId);
  assert.equal((await call(await adminToken(), "DELETE", undefined, "invitations-admin-item", { id })).status, 200);
  assert.equal((await call(await adminToken(), "DELETE", undefined, "invitations-admin-item", { id })).status, 404);
  assert.equal((await call(await bo.token(), "GET")).status, 200);
  assert.equal((await start(await bo.token())).status, 200, "asking again returns the account");
  assert.equal((await call(await bo.token(), "DELETE", { confirm: "DELETE" })).status, 200);
  assert.equal((await start(await bo.token())).body.code, "not_invited");
});

dbTest("someone who deletes their account can start again while they are on the list", async () => {
  const cy = person("cy");
  await invite(cy.email);
  await start(await cy.token());
  assert.equal((await call(await cy.token(), "DELETE", { confirm: "DELETE" })).status, 200);
  assert.equal((await start(await cy.token())).status, 200);
});

dbTest("OPEN_SIGN_UP_ENABLED lets everyone start, only when it is exactly true", async () => {
  for (const [value, status] of [["1", 403], ["false", 403], ["true", 200]]) {
    process.env.OPEN_SIGN_UP_ENABLED = value;
    assert.equal((await start(await person(`open-${value}`).token())).status, status, value);
  }
});

dbTest("inviting queues one email each while email is on, and none twice", async () => {
  const [a, b] = [person("mail-a").email, person("mail-b").email];
  const off = await invite(a);
  assert.deepEqual(off.body, { added: [a], alreadyInvited: [], emailsQueued: 0 });
  assert.equal((await entry(a)).emailStatus, "none");
  const send = async (email) =>
    call(await adminToken(), "POST", undefined, "invitations-admin-send", { id: String((await entry(email)).invitationId) });
  assert.equal((await send(a)).body.code, "email_off");

  process.env.EMAIL_ENABLED = "true";
  assert.deepEqual((await invite(a, b, b)).body, { added: [b], alreadyInvited: [a], emailsQueued: 1 });
  assert.equal((await entry(b)).emailStatus, "pending");
  assert.deepEqual((await send(b)).body, { result: "waiting" });
  const both = await Promise.all([send(a), send(a)]);
  assert.deepEqual(both.map((r) => r.body.result).sort(), ["queued", "waiting"]);
});

dbTest("one unusable address invites nobody", async () => {
  const good = person("good").email;
  for (const [body, code] of [
    [{ emails: [good, "not an address"] }, "invalid_email"],
    [{ emails: [] }, "no_emails"],
    [{ emails: good }, "no_emails"],
    [{ emails: Array(201).fill(good) }, "too_many"],
  ]) {
    const response = await call(await adminToken(), "POST", body, "invitations-admin");
    assert.equal(response.status, 400);
    assert.equal(response.body.code, code);
  }
  assert.equal(await entry(good), undefined);
});

dbTest("nobody but an admin can read or change the list", async () => {
  const dan = person("dan");
  await invite(dan.email);
  await start(await dan.token());
  const id = String((await entry(dan.email)).invitationId);
  for (const [method, route, body] of [
    ["GET", "invitations-admin"],
    ["POST", "invitations-admin", { emails: ["friend@example.com"] }],
    ["DELETE", "invitations-admin-item"],
    ["POST", "invitations-admin-send"],
  ]) {
    const response = await call(await dan.token(), method, body, route, { id });
    assert.equal(response.status, 403, `${method} ${route}`);
    assert.equal(response.body.invitations, undefined);
  }
  assert.ok(await entry(dan.email));
  assert.equal(await entry("friend@example.com"), undefined);
});
