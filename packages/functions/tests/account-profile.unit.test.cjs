// `GET` / `PATCH /api/account` (#701): the signed-in user's own name, email and email choices (#1081).
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");

process.env.AUTH_DEV_BYPASS = "true";
delete process.env.REDIS_URL;

const USER = 7;
let users;
let statements;
/** `user_email_preference` by user id. */
let choices;
/** Thrown by any read of the email choices. */
let choiceReadError;
/** "BEGIN" / "COMMIT" / "ROLLBACK", when a transaction was used. */
let transactions;
let choiceWriteError;

async function fakeQuery(text, params = []) {
  statements.push({ text, params });
  const row = users.get(params[0]);
  if (/to_regclass/.test(text)) return { rows: [{ ready: choiceReadError?.code !== "42P01" }] };
  if (/^\s*SELECT[^;]*FROM user_email_preference/.test(text)) {
    if (choiceReadError) throw choiceReadError;
    const choice = choices.get(params[0]);
    return { rows: choice ? [{ welcome: choice.welcome, newsletter: choice.newsletter }] : [] };
  }
  if (/INSERT INTO user_email_preference/.test(text)) {
    if (choiceWriteError) throw choiceWriteError;
    if (choices.has(params[0])) return { rows: [] };
    const [, welcome, newsletter, source, wording] = params;
    choices.set(params[0], { welcome, newsletter, source, wording });
    return { rows: [{ user_id: String(params[0]) }] };
  }
  if (/UPDATE user_email_preference/.test(text)) {
    if (choiceWriteError) throw choiceWriteError;
    const stored = choices.get(params[0]);
    if (!stored) return { rows: [] };
    let [, welcome, newsletter, source, wording] = params;
    if (/welcome_opt_in AND \$2/.test(text)) welcome &&= stored.welcome;
    if (/newsletter_opt_in AND \$3/.test(text)) newsletter &&= stored.newsletter;
    choices.set(params[0], { welcome, newsletter, source, wording });
    return { rows: [] };
  }
  if (/^\s*UPDATE app_user SET display_name/.test(text)) {
    if (!row) return { rows: [] };
    row.display_name = params[1];
    return { rows: [{ user_id: String(params[0]), ...row }] };
  }
  if (/SELECT user_id, email, to_jsonb/.test(text)) {
    return { rows: row ? [{ user_id: String(params[0]), ...row }] : [] };
  }
  // The sign-in lookup of dev bypass.
  return { rows: row ? [{ user_id: String(params[0]), external_id: `ext-${params[0]}`, email: row.email, role: "user" }] : [] };
}

async function fakeTransaction(run) {
  const before = structuredClone([users, choices]);
  transactions.push("BEGIN");
  try {
    const result = await run({ query: fakeQuery });
    transactions.push("COMMIT");
    return result;
  } catch (error) {
    [users, choices] = before;
    transactions.push("ROLLBACK");
    throw error;
  }
}

const registeredRoutes = {};
const mocks = {
  "@azure/functions": { app: { http: (name, opts) => (registeredRoutes[name] = opts), storageQueue() {}, timer() {} } },
  "../lib/db": { query: fakeQuery, transaction: fakeTransaction },
  [path.resolve(__dirname, "../dist/lib/db.js")]: { query: fakeQuery, transaction: fakeTransaction },
};
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return mocks[request] ? request : originalResolve.call(this, request, ...rest);
};
for (const [id, exports] of Object.entries(mocks)) require.cache[id] = { id, filename: id, loaded: true, exports };

require("../dist/functions/account");

function call(method, { userId = USER, body } = {}) {
  const headers = new Map(userId === null ? [] : [["authorization", `Bearer dev:${userId}`]]);
  return registeredRoutes.account.handler(
    {
      method,
      url: "http://localhost:7071/api/account",
      headers: { get: (name) => headers.get(name.toLowerCase()) ?? null },
      params: {},
      // A client naming someone else must change nothing.
      query: new URLSearchParams("userId=8"),
      json: async () => {
        if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    },
    { log() {}, warn() {}, error() {}, invocationId: "test" }
  );
}

beforeEach(() => {
  users = new Map([
    [7, { email: "ada@example.com", display_name: null }],
    [8, { email: "bo@example.com", display_name: "Bo" }],
  ]);
  statements = [];
  choices = new Map();
  choiceReadError = null;
  choiceWriteError = null;
  transactions = [];
  delete process.env.EMAIL_ENABLED;
});

describe("GET /api/account", () => {
  it("answers the caller's own profile, with no name until one is stored", async () => {
    const res = await call("GET");
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: null });
    assert.equal(res.headers["Cache-Control"], "no-store");
  });

  it("never answers a placeholder as a name", async () => {
    users.get(7).display_name = "unknown";
    assert.equal((await call("GET")).jsonBody.displayName, null);
  });

  it("requires sign-in", async () => {
    assert.equal((await call("GET", { userId: null })).status, 401);
    assert.equal(statements.length, 0);
  });
});

describe("PATCH /api/account", () => {
  it("stores the tidied name on the caller's row only, whatever the body says", async () => {
    const res = await call("PATCH", { body: { displayName: "  Ada   Lovelace ", userId: 8, email: "x@example.com" } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: "Ada Lovelace" });
    assert.equal(users.get(8).display_name, "Bo");
    assert.equal(users.get(7).email, "ada@example.com");
    const update = statements.find((s) => s.text.startsWith("UPDATE app_user SET display_name"));
    assert.deepEqual(update.params, [7, "Ada Lovelace"]);
  });

  it("refuses a missing or unusable name and writes nothing", async () => {
    for (const body of [undefined, {}, { displayName: "" }, { displayName: "unknown" }, { displayName: "a@b.co" }, { displayName: 5 }]) {
      const res = await call("PATCH", { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.jsonBody.code, "invalid_name");
    }
    assert.equal(users.get(7).display_name, null);
  });

  it("requires sign-in", async () => {
    assert.equal((await call("PATCH", { userId: null, body: { displayName: "Ada" } })).status, 401);
    assert.equal(statements.length, 0);
  });
});

const YES = { welcome: true, newsletter: true };
const NO = { welcome: false, newsletter: false };

describe("GET /api/account, email choices", () => {
  it("says nothing about them while email is off, and does not read them", async () => {
    choices.set(7, YES);
    assert.equal("emailPreferences" in (await call("GET")).jsonBody, false);
    assert.equal(statements.some((s) => s.text.includes("user_email_preference")), false);
  });

  it("answers null until a choice is made, then the two choices", async () => {
    process.env.EMAIL_ENABLED = "true";
    choices.set(8, YES);
    assert.equal((await call("GET")).jsonBody.emailPreferences, null);
    choices.set(7, { welcome: false, newsletter: true, source: "account_page" });
    assert.deepEqual((await call("GET")).jsonBody.emailPreferences, { welcome: false, newsletter: true });
  });

  it("still answers the profile, without them, when they cannot be read", async () => {
    process.env.EMAIL_ENABLED = "true";
    for (const code of ["42P01", "42703", "57014"]) {
      choiceReadError = Object.assign(new Error("no"), { code });
      const res = await call("GET");
      assert.equal(res.status, 200, code);
      assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: null });
    }
  });
});

describe("PATCH /api/account, email choices", () => {
  beforeEach(() => {
    process.env.EMAIL_ENABLED = "true";
  });
  const choose = (emailPreferences, rest = {}) =>
    call("PATCH", { body: { emailPreferences, emailChoiceSource: "account_page", ...rest } });

  it("stores choices for an account with no name", async () => {
    const res = await choose({ welcome: false, newsletter: true }, { emailWordingVersion: "2026-12-28", userId: 8 });
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, {
      userId: 7,
      email: "ada@example.com",
      displayName: null,
      emailPreferences: { welcome: false, newsletter: true },
    });
    assert.deepEqual([...choices], [[7, { welcome: false, newsletter: true, source: "account_page", wording: "2026-12-28" }]]);
  });

  it("stores a name and choices in one transaction", async () => {
    const res = await choose(YES, { displayName: "Ada" });
    assert.equal(res.jsonBody.displayName, "Ada");
    assert.deepEqual(res.jsonBody.emailPreferences, YES);
    assert.deepEqual(transactions, ["BEGIN", "COMMIT"]);

    choiceWriteError = new Error("disk full");
    assert.equal((await choose(NO, { displayName: "Bea" })).status, 500);
    assert.equal(transactions.at(-1), "ROLLBACK");
    assert.equal(users.get(7).display_name, "Ada");
  });

  it("refuses unusable choices and writes nothing, the name included", async () => {
    const bad = [
      { emailPreferences: { welcome: "true", newsletter: true } },
      { emailPreferences: { welcome: true } },
      { emailPreferences: null },
      { emailPreferences: [true, true] },
      { emailChoiceSource: undefined },
      { emailChoiceSource: "owner_set" },
      { emailChoiceSource: "unsubscribe" },
      { emailWordingVersion: "x".repeat(33) },
      { emailWordingVersion: 5 },
      { emailWordingVersion: "a\u0000b" },
    ];
    for (const change of bad) {
      const res = await choose(YES, { displayName: "Ada", ...change });
      assert.equal(res.status, 400, JSON.stringify(change));
      assert.equal(res.jsonBody.code, "invalid_email_preferences", JSON.stringify(change));
    }
    assert.equal((await choose(YES, { emailWordingVersion: "x".repeat(32) })).status, 200);
    assert.equal(users.get(7).display_name, null);
  });

  it("refuses an unusable name even with good choices, and nothing at all", async () => {
    assert.equal((await choose(YES, { displayName: "" })).jsonBody.code, "invalid_name");
    assert.equal((await call("PATCH", { body: { emailChoiceSource: "account_page" } })).jsonBody.code, "invalid_name");
    assert.equal(choices.size, 0);
  });

  describe("while email is off", () => {
    const stored = (preferences) => ({ ...preferences, source: "first_sign_in", wording: "v1" });
    beforeEach(() => {
      delete process.env.EMAIL_ENABLED;
    });

    it("stores a no over a stored yes, and leaves the choices out of the answer", async () => {
      choices.set(7, stored(YES));
      choices.set(8, stored(YES));
      const res = await choose(NO, { emailWordingVersion: "v2", userId: 8 });
      assert.equal(res.status, 200);
      assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: null });
      assert.deepEqual(choices.get(7), { ...NO, source: "account_page", wording: "v2" });
      assert.deepEqual(choices.get(8), stored(YES));
    });

    it("applies each no by itself and never turns one on", async () => {
      choices.set(7, stored({ welcome: true, newsletter: false }));
      await choose({ welcome: false, newsletter: true });
      assert.deepEqual(choices.get(7), { ...NO, source: "account_page", wording: null });

      choices.set(7, stored(NO));
      assert.equal((await choose(YES)).status, 200);
      assert.deepEqual(choices.get(7), stored(NO));
    });

    it("creates no row, whatever was sent", async () => {
      for (const sent of [YES, NO]) assert.equal((await choose(sent)).status, 200);
      assert.equal(choices.size, 0);
      assert.equal(statements.some((s) => /INSERT/.test(s.text)), false);
    });

    it("saves the name and the no in one transaction", async () => {
      choices.set(7, stored(YES));
      assert.equal((await choose(NO, { displayName: "Ada" })).jsonBody.displayName, "Ada");
      assert.deepEqual(transactions, ["BEGIN", "COMMIT"]);
      choiceWriteError = new Error("disk full");
      assert.equal((await choose(NO, { displayName: "Bea" })).status, 500);
      assert.equal(users.get(7).display_name, "Ada");
    });

    it("ignores unusable choices and saves the name, with the statements of a name alone", async () => {
      choices.set(7, stored(YES));
      const res = await choose({ welcome: "bad" }, { displayName: "Ada" });
      assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: "Ada" });
      const withBadChoices = statements;
      statements = [];
      await call("PATCH", { body: { displayName: "Ada" } });
      assert.deepEqual(statements, withBadChoices);
      assert.deepEqual(transactions, []);
      assert.deepEqual(choices.get(7), stored(YES));
    });

    it("saves the name on a database without the tables", async () => {
      choiceReadError = Object.assign(new Error("no"), { code: "42P01" });
      assert.equal((await choose(NO, { displayName: "Ada" })).jsonBody.displayName, "Ada");
      assert.equal(statements.some((s) => /(INSERT INTO|UPDATE) user_email_preference/.test(s.text)), false);
    });
  });

  it("treats a database without the tables as email off", async () => {
    choiceReadError = Object.assign(new Error("no"), { code: "42P01" });
    const res = await choose(YES, { displayName: "Ada" });
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: "Ada" });
    assert.equal(choices.size, 0);
  });

  it("answers 404 and stores nothing for an account that has just gone", async () => {
    const original = users.get.bind(users);
    let lookups = 0;
    users.get = (id) => ((lookups += 1) > 1 ? undefined : original(id));
    assert.equal((await choose(YES)).status, 404);
    assert.equal(choices.size, 0);
  });
});

describe("POST /api/account with dev bypass", () => {
  it("creates nothing, and saves the choice on the account it looks up", async () => {
    process.env.EMAIL_ENABLED = "true";
    const res = await call("POST", { body: { displayName: "Ada", emailPreferences: NO, emailChoiceSource: "account_page" } });
    assert.deepEqual(res.jsonBody, { userId: 7, email: "ada@example.com", displayName: null, emailPreferences: NO });
    assert.deepEqual([...choices], [[7, { ...NO, source: "first_sign_in", wording: null }]]);
  });
});

describe("any other method", () => {
  it("is refused rather than treated as a deletion", async () => {
    const res = await call("patch", { body: { confirm: "DELETE" } });
    assert.equal(res.status, 405);
  });
});
