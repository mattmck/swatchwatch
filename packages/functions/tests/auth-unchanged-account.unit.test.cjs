/**
 * Checking who is calling writes only when something changed (#727): `findOrLinkUser` reads the
 * account on every call and opens its write transaction only for a new or changed email or role, or
 * a last-seen time over an hour old. Suspension and deletion are seen on the very next call.
 *
 * Runs without a database: `./db` and `./telemetry` are replaced via require interception.
 */
const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

const HOUR = 60 * 60 * 1000;
let users;
let identities;
let reads;
let transactions;
let deleteBeforeUpdate;

/** What the read before the transaction returns: ids are BIGINT, so strings. */
async function poolQuery(sql, params) {
  assert.match(sql, /^\s*SELECT\b/, "nothing is written outside the transaction");
  assert.match(sql, /to_jsonb\(app_user\.\*\) ->> 'suspended_at'\) IS NOT NULL AS suspended/);
  assert.match(sql, /uei\.last_seen_at > now\(\) - interval '1 hour' AS "seenRecently"/);
  reads += 1;
  const identity = identities.find((i) => i.externalId === params[0]);
  const user = identity && users.find((u) => u.id === identity.userId);
  if (!user) return { rows: [] };
  return {
    rows: [
      {
        userId: String(user.id),
        role: user.role,
        suspended: user.suspended === true,
        email: user.email,
        identityEmail: identity.email,
        seenRecently: Date.now() - identity.seenAt < HOUR,
      },
    ],
  };
}

async function clientQuery(sql, params = []) {
  if (/FROM\s+user_external_identities\s+uei/.test(sql)) {
    const identity = identities.find((i) => i.externalId === params[0] && users.some((u) => u.id === i.userId));
    return { rows: identity ? [{ userId: identity.userId }] : [] };
  }
  if (/UPDATE\s+app_user/.test(sql)) {
    if (deleteBeforeUpdate) [users, identities] = [[], []];
    const user = users.find((u) => u.id === params[0]);
    if (!user) return { rows: [] };
    user.email = params[1] ?? user.email;
    user.role = params[2];
    return { rows: [{ role: user.role, suspended: user.suspended === true }] };
  }
  if (/INSERT\s+INTO\s+app_user/.test(sql)) {
    const user = { id: 50 + users.length, email: params[1], role: params[3] };
    users.push(user);
    return { rows: [{ userId: user.id, role: user.role }] };
  }
  if (/INSERT\s+INTO\s+user_external_identities/.test(sql)) {
    const [userId, externalId, email] = params;
    const existing = identities.find((i) => i.externalId === externalId);
    if (existing) Object.assign(existing, { userId, email: email ?? existing.email, seenAt: Date.now() });
    else identities.push({ userId, externalId, email, seenAt: Date.now() });
  }
  return { rows: [] };
}

const originalResolve = Module._resolveFilename;
const mocks = {
  jose: { createRemoteJWKSet: () => ({}), jwtVerify: async () => ({ payload: {} }) },
  "./db": {
    query: poolQuery,
    transaction: async (cb) => {
      transactions += 1;
      return cb({ query: clientQuery });
    },
  },
  "./telemetry": { trackEvent: () => {}, trackException: () => {} },
};
Module._resolveFilename = function (request, parent, ...rest) {
  if (Object.prototype.hasOwnProperty.call(mocks, request) && parent && /dist[\\/]lib[\\/]auth\.js$/.test(parent.filename || "")) {
    return `mock-unchanged:${request}`;
  }
  return originalResolve.call(this, request, parent, ...rest);
};
for (const [id, exports] of Object.entries(mocks)) {
  const key = `mock-unchanged:${id}`;
  require.cache[key] = { id: key, filename: key, loaded: true, exports };
}

const { findOrLinkUser } = require("../dist/lib/auth");

const signIn = ({ externalId = "ext-a", email = "a@example.com", role = "user", verified = true } = {}) =>
  findOrLinkUser(externalId, email, role, verified);

beforeEach(() => {
  users = [{ id: 7, email: "a@example.com", role: "user" }];
  identities = [{ userId: 7, externalId: "ext-a", email: "a@example.com", seenAt: Date.now() - 1000 }];
  reads = 0;
  transactions = 0;
  deleteBeforeUpdate = false;
});

describe("findOrLinkUser — an account with nothing to write", () => {
  it("answers from one read, with a numeric id", async () => {
    assert.deepEqual(await signIn(), { userId: 7, role: "user", suspended: false });
    assert.deepEqual([reads, transactions], [1, 0]);
  });

  it("ignores letter case, and a token that proves no email", async () => {
    await signIn({ email: "A@Example.com" });
    await signIn({ email: undefined });
    await signIn({ email: "someone-else@example.com", verified: false });
    assert.equal(transactions, 0);
    assert.equal(users[0].email, "a@example.com");
  });

  it("refuses a suspended account, and takes the admin role away, on the very next call", async () => {
    await signIn();
    users[0].suspended = true;
    assert.equal((await signIn()).suspended, true);

    users[0].suspended = false;
    assert.equal((await signIn({ role: "admin" })).role, "admin");
    assert.equal((await signIn({ role: "user" })).role, "user");
    assert.equal(users[0].role, "user");
  });

  it("does not answer for a deleted account, and does not bring it back", async () => {
    await signIn();
    users = [];
    identities = [];
    await assert.rejects(signIn(), { code: "no_account" });
    assert.deepEqual([users, identities], [[], []]);
  });
});

describe("findOrLinkUser — an account deleted while its sign-in is being checked", () => {
  it("is refused, and its identity is not linked again", async () => {
    // The lookup still sees the account; the update waits for the deletion and matches no row.
    deleteBeforeUpdate = true;
    await assert.rejects(signIn({ email: "new@example.com" }), { code: "no_account" });
    assert.deepEqual([users, identities], [[], []]);
  });
});

describe("findOrLinkUser — writes when something changed", () => {
  it("a new email or a new role, once", async () => {
    await signIn({ email: "new@example.com" });
    await signIn({ email: "new@example.com" });
    assert.equal(users[0].email, "new@example.com");
    assert.equal(identities[0].email, "new@example.com");
    assert.equal(transactions, 1);

    await signIn({ email: "new@example.com", role: "admin" });
    await signIn({ email: "new@example.com", role: "admin" });
    assert.equal(transactions, 2);
  });

  it("the last-seen time, at most once an hour", async () => {
    identities[0].seenAt = Date.now() - HOUR - 1000;
    await signIn();
    await signIn();
    assert.equal(transactions, 1);
    assert.ok(Date.now() - identities[0].seenAt < 5000);
  });
});
