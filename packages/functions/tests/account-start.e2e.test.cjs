/**
 * End-to-end test for "an account exists only because someone asked for it": after `DELETE
 * /api/account`, a sign-in from before the deletion is refused with 401 `no_account`, also with a
 * renewed token, until `POST /api/account` starts a new, empty account. Every other signed-in route gives
 * the same answer.
 *
 * The other suites sign in with `dev:<user_id>`, which cannot express "a good sign-in without an
 * account". So the compiled handlers run in this process with real RS256 tokens (the tenant's
 * metadata and keys are a stubbed `fetch`) against the real Postgres: concurrent requests are
 * concurrent transactions. No Functions host is needed.
 *
 * Email choices made with the start (#1081) are covered here too: one transaction with the account.
 *
 * Every case skips (not fails) when the database is missing, unless E2E_REQUIRE_HOST=true.
 *
 * Run: node --test tests/account-start.e2e.test.cjs (also part of npm run test:e2e).
 */
const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const { inspect } = require("node:util");

const REQUIRE_HOST = process.env.E2E_REQUIRE_HOST === "true";
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const EXTERNAL_ID_PREFIX = `e2e-account-start-${RUN_ID}`;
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
// Anyone may start an account here; the invite list has its own suite (invitations.e2e).
process.env.OPEN_SIGN_UP_ENABLED = "true";
delete process.env.AUTH_DEV_BYPASS;
// The share routes answer 404 while they are off.
process.env.SHAREABLE_WISHLIST_ENABLED = "true";
process.env.SHAREABLE_LOOKS_ENABLED = "true";
process.env.IMAGE_PROXY_SIGNING_KEY ??= "e2e-account-start";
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
const db = require("../dist/lib/db");

const preferences = require("../dist/lib/email/preferences");
const { runEmailSender } = require("../dist/lib/email/sender");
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
  if (!unavailable) await db.query(`DELETE FROM app_user WHERE external_id LIKE $1`, [`${EXTERNAL_ID_PREFIX}%`]);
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

async function call(token, method, body, route = "account") {
  const response = await routes[route].handler(
    {
      method,
      url: "http://localhost/api/account",
      headers: new Headers({ authorization: `Bearer ${token}` }),
      params: {},
      query: new URLSearchParams(),
      json: async () => body,
    },
    context
  );
  return { status: response.status, body: response.jsonBody };
}

const start = (token, displayName = "Ada") => call(token, "POST", { displayName });
const remove = (token) => call(token, "DELETE", { confirm: "DELETE" });

async function accountsOf({ externalId }) {
  const result = await db.query(
    `SELECT user_id::int AS id FROM app_user WHERE external_id = $1
     UNION SELECT user_id::int FROM user_external_identities WHERE external_id = $1`,
    [externalId]
  );
  return result.rows.map((row) => row.id);
}

function assertRefused(response) {
  assert.equal(response.status, 401, JSON.stringify(response.body));
  assert.equal(response.body.code, "no_account");
}

dbTest("signing in does not create an account; asking for one does, once", async () => {
  const ada = person("new");
  const token = await ada.token();
  assertRefused(await call(token, "GET"));
  assertRefused(await call(token, "POST", undefined, "auth-validate"));
  assert.deepEqual(await accountsOf(ada), []);

  assert.equal((await start(token, "ada@example.com")).body.code, "invalid_name");
  assert.deepEqual(await accountsOf(ada), []);

  const started = await start(token, " Ada  Lovelace ");
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(started.body.displayName, "Ada Lovelace");
  const again = await start(await ada.token(), "Someone Else");
  assert.deepEqual(again.body, started.body, "asking again returns the same account, name unchanged");
  assert.deepEqual(await accountsOf(ada), [started.body.userId]);
});

dbTest("after a deletion the old token and a renewed one are refused, until a new account is started", async () => {
  const ada = person("deleted");
  const oldToken = await ada.token();
  const first = (await start(oldToken)).body.userId;
  assert.equal((await call(oldToken, "GET")).status, 200);
  assert.equal((await remove(oldToken)).status, 200);

  assertRefused(await call(oldToken, "GET"));
  assertRefused(await call(oldToken, "PATCH", { displayName: "Ada" }));
  assertRefused(await remove(oldToken));
  assertRefused(await call(await ada.token(), "GET"));
  assert.deepEqual(await accountsOf(ada), []);

  // A new sign-in is also only a token: it is the request to start that makes the account.
  const newSignIn = await ada.token();
  assertRefused(await call(newSignIn, "GET"));
  const second = await start(newSignIn, "Ada again");
  assert.equal(second.status, 200);
  assert.notEqual(second.body.userId, first);
  assert.equal(second.body.displayName, "Ada again");
  assert.equal((await call(oldToken, "GET")).body.userId, second.body.userId);
});

dbTest("requests that overlap a deletion never bring the account back", async () => {
  for (let round = 0; round < 5; round += 1) {
    const ada = person(`overlap-${round}`);
    const token = await ada.token();
    await start(token);
    // An old last-seen time makes every sign-in check open its write transaction.
    await db.query(`UPDATE user_external_identities SET last_seen_at = now() - interval '2 hours' WHERE external_id = $1`, [
      ada.externalId,
    ]);
    const readers = () => Array.from({ length: 4 }, () => call(token, "GET"));
    const [deleted, ...answers] = await Promise.all([remove(token), ...readers()]);
    assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
    for (const answer of answers) {
      // 404: signed in just before the commit, read just after it.
      assert.ok([200, 401, 404].includes(answer.status), JSON.stringify(answer));
      if (answer.status === 401) assert.equal(answer.body.code, "no_account");
    }
    for (const answer of await Promise.all(readers())) assertRefused(answer);
    assert.deepEqual(await accountsOf(ada), []);
  }
});

dbTest("a sign-in check waiting on the deletion's lock is refused when it commits", async () => {
  const ada = person("lock");
  const token = await ada.token();
  const { userId } = (await start(token)).body;
  await db.query(`UPDATE user_external_identities SET last_seen_at = now() - interval '2 hours' WHERE user_id = $1`, [userId]);
  let waiting;
  await db.transaction(async (client) => {
    await client.query("SELECT 1 FROM app_user WHERE user_id = $1 FOR UPDATE", [userId]);
    waiting = call(token, "GET");
    for (let i = 0; ; i += 1) {
      const blocked = await db.query(
        `SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%UPDATE app_user%' AND datname = current_database()`
      );
      if (blocked.rows.length > 0) break;
      assert.ok(i < 100, "the sign-in check never waited for the lock");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await client.query("DELETE FROM app_user WHERE user_id = $1", [userId]);
  });
  assertRefused(await waiting);
  assert.deepEqual(await accountsOf(ada), []);
});

dbTest("starting an account several times at once makes one", async () => {
  const ada = person("race");
  const token = await ada.token();
  const answers = await Promise.all(Array.from({ length: 6 }, () => start(token)));
  assert.deepEqual([...new Set(answers.map((a) => a.status))], [200], JSON.stringify(answers));
  const ids = new Set(answers.map((a) => a.body.userId));
  assert.equal(ids.size, 1);
  assert.deepEqual(await accountsOf(ada), [...ids]);
});

dbTest("every signed-in route gives a sign-in without an account the same answer", async () => {
  const token = await person("everywhere").token();
  const { USER_FEATURE_NAMES } = require("swatchwatch-shared");
  for (const file of fs.readdirSync(path.join(__dirname, "../dist/functions")).filter((name) => name.endsWith(".js"))) {
    require(`../dist/functions/${file}`);
  }
  const source = (file) => fs.readFileSync(path.join(__dirname, "../src/functions", file), "utf8");
  const signedIn = fs.readdirSync(path.join(__dirname, "../src/functions")).flatMap((file) =>
    [...source(file).matchAll(/app\.http\(\s*"([^"]+)",\s*\{([\s\S]*?)\n\}\);/g)]
      .filter(([, , body]) => /withAuth\(|withAdmin\(/.test(body))
      .map(([, name]) => name)
  );
  assert.ok(signedIn.length > 80, `only ${signedIn.length} routes found`);
  for (const name of signedIn) {
    const method = routes[name].methods.find((candidate) => candidate !== "OPTIONS");
    const answer = await call(token, method, {}, name);
    assert.deepEqual([answer.status, answer.body?.code], [401, "no_account"], `${method} ${name}`);
  }
  // Which features to show is asked before there is an account: what everyone sees, and no error.
  const flags = await call(token, "GET", undefined, "config-flags");
  assert.equal(flags.status, 200);
  assert.deepEqual(Object.keys(flags.body.features).sort(), [...USER_FEATURE_NAMES].sort());
  assert.deepEqual(await accountsOf(person("everywhere")), []);
});

const YES = { welcome: true, newsletter: true };
const NO = { welcome: false, newsletter: false };
const startWith = (token, emailPreferences, rest = {}) =>
  call(token, "POST", { displayName: "Ada", emailPreferences, emailWordingVersion: "v1", ...rest });

async function emailRowsOf(userId) {
  const choices = await db.query(
    `SELECT welcome_opt_in AS welcome, newsletter_opt_in AS newsletter, source, wording_version AS wording
     FROM user_email_preference WHERE user_id = $1`,
    [userId]
  );
  const messages = await db.query(`SELECT kind, status FROM email_message WHERE user_id = $1`, [userId]);
  return { choices: choices.rows, messages: messages.rows };
}
const WELCOME = { kind: "welcome", status: "pending" };
const accountsCounted = () => written.filter((entry) => entry.includes("'account.created'")).length;

dbTest("the refusal names the caller's own proven address, only while email is on", async () => {
  const ada = person("ask");
  assert.equal("emailChoiceFor" in (await call(await ada.token(), "GET")).body, false);
  process.env.EMAIL_ENABLED = "true";
  const refused = await call(await ada.token(), "GET");
  assertRefused(refused);
  assert.equal(refused.body.emailChoiceFor, ada.email.toLowerCase());
  const unproven = await call(await ada.token({ idp: "facebook.com" }), "GET");
  assertRefused(unproven);
  assert.equal("emailChoiceFor" in unproven.body, false);
  assert.ok(written.length > 0);
  assert.doesNotMatch(written.join("\n"), /@example\.com/i, "the address is in no log or telemetry");
});

dbTest("starting with a yes stores it and queues one welcome; the source is never the client's", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("yes");
  const started = await startWith(await ada.token(), YES, { emailChoiceSource: "account_page" });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.deepEqual(started.body.emailPreferences, YES);
  const { userId } = started.body;
  assert.deepEqual(await emailRowsOf(userId), {
    choices: [{ ...YES, source: "first_sign_in", wording: "v1" }],
    messages: [WELCOME],
  });
  assert.equal(accountsCounted(), 1);
  assert.deepEqual((await call(await ada.token(), "GET")).body.emailPreferences, YES);

  // Asking again changes the choice, not the account, and queues nothing more.
  const again = await startWith(await ada.token(), NO);
  assert.equal(again.body.userId, userId);
  assert.deepEqual(again.body.emailPreferences, NO);
  await startWith(await ada.token(), YES);
  assert.deepEqual((await emailRowsOf(userId)).messages, [WELCOME]);
  assert.equal(accountsCounted(), 1, "an account is counted once, however often it is started");
});

dbTest("a start by a second sign-in with the same proven address saves the choice on that account", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("linked");
  const { userId } = (await start(await ada.token())).body;
  const second = await startWith(await ada.token({ oid: `${ada.externalId}-second` }), YES);
  assert.equal(second.body.userId, userId);
  assert.deepEqual(second.body.emailPreferences, YES);
  assert.deepEqual((await emailRowsOf(userId)).messages, [WELCOME]);
});

dbTest("starting without choices, as the phone does, asks later; email off ignores them", async () => {
  const off = await startWith(await person("off").token(), { welcome: "bad" });
  assert.equal(off.status, 200);
  assert.equal("emailPreferences" in off.body, false);
  assert.deepEqual(await emailRowsOf(off.body.userId), { choices: [], messages: [] });

  process.env.EMAIL_ENABLED = "true";
  const phone = await start(await person("phone").token());
  assert.equal(phone.body.emailPreferences, null);
  assert.deepEqual(await emailRowsOf(phone.body.userId), { choices: [], messages: [] });
});

dbTest("a start whose token proves no address keeps the choice and queues no welcome", async () => {
  process.env.EMAIL_ENABLED = "true";
  const started = await startWith(await person("unproven").token({ idp: "facebook.com" }), YES);
  assert.equal(started.body.email, null);
  const rows = await emailRowsOf(started.body.userId);
  assert.equal(rows.choices.length, 1);
  assert.deepEqual(rows.messages, []);
});

dbTest("unusable choices create nothing", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("invalid");
  for (const [emailPreferences, rest] of [
    [{ welcome: "yes", newsletter: true }, {}],
    [YES, { emailWordingVersion: "x".repeat(33) }],
  ]) {
    const response = await startWith(await ada.token(), emailPreferences, rest);
    assert.equal(response.status, 400);
    assert.equal(response.body.code, "invalid_email_preferences");
  }
  assert.deepEqual(await accountsOf(ada), []);
});

dbTest("starting several times at once with choices makes one account, one choice and one welcome", async () => {
  process.env.EMAIL_ENABLED = "true";
  for (const claims of [{}, { idp: "facebook.com" }]) {
    const ada = person(`race-choice-${claims.idp ?? "proven"}`);
    const token = await ada.token(claims);
    const answers = await Promise.all(Array.from({ length: 6 }, () => startWith(token, YES)));
    assert.deepEqual([...new Set(answers.map((a) => a.status))], [200], JSON.stringify(answers));
    const ids = await accountsOf(ada);
    assert.equal(ids.length, 1);
    const rows = await emailRowsOf(ids[0]);
    assert.equal(rows.choices.length, 1);
    assert.deepEqual(rows.messages, claims.idp ? [] : [WELCOME]);
  }
});

dbTest("a choice that cannot be written leaves no account behind", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("rollback");
  const real = preferences.saveEmailChoice;
  try {
    // 42P01 is also what makes sign-in fall back to the statements for an old database.
    for (const code of [undefined, "42P01", "42703"]) {
      preferences.saveEmailChoice = async (...args) => {
        await real(...args);
        throw Object.assign(new Error("write failed"), { code });
      };
      const response = await startWith(await ada.token(), YES);
      assert.equal(response.status, 503, JSON.stringify(response.body));
      assert.deepEqual(await accountsOf(ada), [], String(code));
    }
    assert.doesNotMatch(written.join("\n"), /account\.created/, "no account is counted");
    assert.doesNotMatch(written.join("\n"), /@example\.com/i);
  } finally {
    preferences.saveEmailChoice = real;
  }
  assert.equal((await startWith(await ada.token(), YES)).status, 200);
});

dbTest("a suspended account is refused before its choice is written", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("suspended");
  const { userId } = (await startWith(await ada.token(), NO)).body;
  await db.query(`UPDATE app_user SET suspended_at = now() WHERE user_id = $1`, [userId]);
  const before = await emailRowsOf(userId);
  for (const method of ["POST", "PATCH"]) {
    const response = await call(await ada.token(), method, {
      displayName: "Ada",
      emailPreferences: YES,
      emailChoiceSource: "account_page",
    });
    assert.equal(response.status, 403);
    assert.equal(response.body.code, "account_suspended");
  }
  assert.deepEqual(await emailRowsOf(userId), before);
});

dbTest("PATCH stores a choice on the caller's account only", async () => {
  process.env.EMAIL_ENABLED = "true";
  const [ada, bo] = [person("patch-a"), person("patch-b")];
  const a = (await start(await ada.token())).body.userId;
  const b = (await start(await bo.token())).body.userId;
  await db.query(`UPDATE app_user SET display_name = NULL WHERE user_id = $1`, [a]);
  const response = await call(await ada.token(), "PATCH", {
    userId: b,
    emailPreferences: YES,
    emailChoiceSource: "first_sign_in",
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal(response.body.displayName, null);
  assert.deepEqual(response.body.emailPreferences, YES);
  assert.deepEqual((await emailRowsOf(a)).messages, [WELCOME]);
  assert.deepEqual(await emailRowsOf(b), { choices: [], messages: [] });
});

dbTest("a no from the Account page while email is off cancels the welcome that was waiting", async () => {
  process.env.EMAIL_ENABLED = "true";
  const ada = person("off-page");
  const { userId } = (await startWith(await ada.token(), YES)).body;
  assert.deepEqual((await emailRowsOf(userId)).messages, [WELCOME]);

  delete process.env.EMAIL_ENABLED;
  const response = await call(await ada.token(), "PATCH", {
    emailPreferences: NO,
    emailChoiceSource: "account_page",
    emailWordingVersion: "v2",
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.equal("emailPreferences" in response.body, false);

  process.env.EMAIL_ENABLED = "true";
  assert.deepEqual((await call(await ada.token(), "GET")).body.emailPreferences, NO);
  let sends = 0;
  const report = await runEmailSender({
    // The claim, the one statement without parameters, takes any due row: here only this account's.
    query: (text, params) => {
      if (params) return db.query(text, params);
      const claim = text.replace("WHERE status = 'pending'", `WHERE user_id = ${userId} AND status = 'pending'`);
      assert.notEqual(claim, text);
      return db.query(claim);
    },
    send: async () => {
      sends += 1;
      return { outcome: "sent", providerId: null };
    },
    now: () => new Date(),
    config: { from: "", webUrl: "", apiUrl: "", environment: "test", subjectPrefix: "" },
  });
  assert.deepEqual(report, { sent: 0, cancelled: 1, failed: 0, waiting: 0, problems: [] });
  assert.equal(sends, 0);
  assert.deepEqual(await emailRowsOf(userId), {
    choices: [{ ...NO, source: "account_page", wording: "v2" }],
    messages: [{ kind: "welcome", status: "cancelled" }],
  });
});
