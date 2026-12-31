/**
 * Token validation against the real `jose`: what is accepted, what is refused with 401, and what
 * is a server fault (503) rather than the caller's (#669).
 *
 * The tenant's metadata and keys are served by a stubbed `fetch`; only `./db` and `./telemetry`
 * are replaced, so signature, issuer, audience and expiry are checked for real.
 */
const { describe, it, before, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { inspect } = require("node:util");

const AUTH_PATH = path.join(__dirname, "..", "dist", "lib", "auth.js");
const TENANT = "testtenant";
const CLIENT_ID = "test-client";
const ISSUER = "https://11111111-1111-1111-1111-111111111111.ciamlogin.com/11111111-1111-1111-1111-111111111111/v2.0";
const JWKS_URI = "https://testtenant.ciamlogin.com/keys";

let created = [];
let hasAccount = true;
let dbError = null;
async function clientQuery(sql, params = []) {
  if (dbError) throw dbError;
  const text = String(sql);
  if (/^\s*(SAVEPOINT|RELEASE|ROLLBACK)/i.test(text)) return { rows: [] };
  if (/INSERT\s+INTO\s+app_user/i.test(text)) {
    created.push(params[0]);
    hasAccount = true;
    return { rows: [{ userId: 7, role: params[3] }] };
  }
  if (hasAccount && /UPDATE\s+app_user/i.test(text)) return { rows: [{ role: params[2] }] };
  if (hasAccount && /FROM\s+user_external_identities/i.test(text)) return { rows: [{ userId: 7 }] };
  return { rows: [] };
}

const mocks = {
  "./db": { query: clientQuery, transaction: async (cb) => cb({ query: clientQuery }) },
  "./telemetry": { trackEvent: () => {}, trackException: () => {} },
};
// Anyone may start an account here; the invite list has its own suite (invitations.e2e).
process.env.OPEN_SIGN_UP_ENABLED = "true";
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function (request, parent, ...rest) {
  if (Object.prototype.hasOwnProperty.call(mocks, request) && parent && parent.filename === AUTH_PATH) {
    return `mock:${request}`;
  }
  return originalResolve.call(this, request, parent, ...rest);
};
for (const [id, exports] of Object.entries(mocks)) {
  const key = `mock:${id}`;
  require.cache[key] = { id: key, filename: key, loaded: true, exports };
}

let jose;
let signingKey;
let otherKey;
let publicJwk;
/** How the metadata endpoint answers: "ok", "network", "dropped" (body never arrives) or a status. */
let metadata = "ok";
let jwksStatus = 200;
let metadataCalls = 0;
const originalFetch = global.fetch;

async function fakeFetch(url) {
  const href = String(url instanceof URL ? url.href : url);
  if (href.includes("/.well-known/openid-configuration")) {
    metadataCalls += 1;
    if (metadata === "network") throw new TypeError("fetch failed");
    if (metadata === "dropped") {
      return new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) }));
    }
    if (metadata !== "ok") return new Response("unavailable", { status: metadata });
    return Response.json({ issuer: ISSUER, jwks_uri: JWKS_URI });
  }
  if (href === JWKS_URI) {
    if (jwksStatus !== 200) return new Response("unavailable", { status: jwksStatus });
    return Response.json({ keys: [publicJwk] });
  }
  throw new Error(`unexpected fetch: ${href}`);
}

/** A fresh copy of the module, so nothing it caches survives from another test. */
function loadAuth() {
  delete require.cache[AUTH_PATH];
  return require(AUTH_PATH);
}

async function sign(claims = {}, { key = signingKey, issuer = ISSUER, audience = CLIENT_ID, expires = "1h", alg = "RS256" } = {}) {
  let jwt = new jose.SignJWT({ oid: "oid-1", ...claims })
    .setProtectedHeader({ alg, kid: "k1" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt();
  if (expires !== null) jwt = jwt.setExpirationTime(expires);
  return jwt.sign(key);
}

function request(token) {
  return {
    method: "GET",
    headers: { get: (n) => (n.toLowerCase() === "authorization" ? `Bearer ${token}` : null) },
  };
}
const context = { log() {}, warn() {}, error() {} };

/** Runs the token through `withAuth` and returns the HTTP answer. */
async function call(auth, token) {
  const handler = auth.withAuth(async (_req, _ctx, userId) => ({ status: 200, jsonBody: { userId } }));
  return handler(request(token), context);
}

before(async () => {
  jose = await import("jose");
  const pair = await jose.generateKeyPair("RS256", { extractable: true });
  signingKey = pair.privateKey;
  otherKey = (await jose.generateKeyPair("RS256")).privateKey;
  publicJwk = { ...(await jose.exportJWK(pair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

beforeEach(() => {
  created = [];
  hasAccount = true;
  dbError = null;
  metadata = "ok";
  jwksStatus = 200;
  metadataCalls = 0;
  global.fetch = fakeFetch;
  process.env.AZURE_AD_B2C_TENANT = TENANT;
  process.env.AZURE_AD_B2C_CLIENT_ID = CLIENT_ID;
  delete process.env.AUTH_DEV_BYPASS;
  delete process.env.EMAIL_ENABLED;
});
afterEach(() => {
  global.fetch = originalFetch;
  delete process.env.AZURE_AD_B2C_TENANT;
  delete process.env.AZURE_AD_B2C_CLIENT_ID;
  delete process.env.EMAIL_ENABLED;
});

describe("lib/auth token validation", () => {
  it("accepts a token signed by the tenant for this app", async () => {
    const res = await call(loadAuth(), await sign());
    assert.equal(res.status, 200);
    assert.deepEqual(res.jsonBody, { userId: 7 });
  });

  it("answers a good token without an account with 401 no_account, and creates none", async () => {
    hasAccount = false;
    const res = await call(loadAuth(), await sign());
    assert.equal(res.status, 401);
    assert.equal(res.jsonBody.code, "no_account");
    assert.deepEqual(created, []);
  });

  it("accepts the api:// audience and a token that expired a few seconds ago", async () => {
    const auth = loadAuth();
    assert.equal((await call(auth, await sign({}, { audience: `api://${CLIENT_ID}` }))).status, 200);
    const justExpired = Math.floor(Date.now() / 1000) - 5;
    assert.equal((await call(auth, await sign({}, { expires: justExpired }))).status, 200);
  });

  const refused = {
    "an expired token": () => sign({}, { expires: Math.floor(Date.now() / 1000) - 3600 }),
    "a token with no expiry": () => sign({}, { expires: null }),
    "another tenant's issuer": () => sign({}, { issuer: "https://evil.ciamlogin.com/x/v2.0" }),
    "another app's audience": () => sign({}, { audience: "other-app" }),
    "a signature from another key": () => sign({}, { key: otherKey }),
    "a symmetric signature": () => sign({}, { alg: "HS256", key: new Uint8Array(32) }),
    "an unsigned token": async () => {
      const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
      return `${part({ alg: "none" })}.${part({ oid: "oid-1", iss: ISSUER, aud: CLIENT_ID })}.`;
    },
    "something that is not a token": async () => "not-a-jwt",
  };
  for (const [what, make] of Object.entries(refused)) {
    it(`refuses ${what} with 401 and creates no account`, async () => {
      const auth = loadAuth();
      const token = await make();
      hasAccount = false;
      await assert.rejects(auth.createAccount(request(token), context, { displayName: "Ada" }), auth.AuthError);
      const res = await call(auth, token);
      assert.equal(res.status, 401);
      assert.match(res.jsonBody.error, /sign in again/i);
      assert.deepEqual(created, []);
    });
  }

  it("never takes the role or identity from anything but the verified claims", async () => {
    const auth = loadAuth();
    const admin = auth.withAdmin(async () => ({ status: 200 }));
    assert.equal((await admin(request(await sign({ roles: ["user"] })), context)).status, 403);
  });
});

describe("lib/auth: the address in a no_account answer (#1081)", () => {
  const proven = { email: " Ada@Example.com ", preferred_username: "ada@example.com" };
  const refuse = async (claims) => {
    hasAccount = false;
    return call(loadAuth(), await sign(claims));
  };

  it("is the one the caller's own token proves, only while email is on", async () => {
    const off = await refuse(proven);
    assert.deepEqual(Object.keys(off.jsonBody).sort(), ["code", "error"]);

    process.env.EMAIL_ENABLED = "true";
    const on = await refuse(proven);
    assert.equal(on.status, 401);
    assert.equal(on.jsonBody.code, "no_account");
    assert.equal(on.jsonBody.emailChoiceFor, "ada@example.com");
    assert.match(new Headers(on.headers).get("cache-control"), /no-store/);
    assert.deepEqual(created, []);
  });

  it("is left out when the token does not prove one", async () => {
    process.env.EMAIL_ENABLED = "true";
    for (const claims of [
      {},
      { email: "ada@example.com" },
      { ...proven, idp: "facebook.com" },
      { ...proven, preferred_username: "someone@example.com" },
    ]) {
      const res = await refuse(claims);
      assert.equal(res.jsonBody.code, "no_account");
      assert.equal("emailChoiceFor" in res.jsonBody, false, JSON.stringify(claims));
    }
  });

  it("is never in the answer to a token that is refused", async () => {
    process.env.EMAIL_ENABLED = "true";
    hasAccount = false;
    const res = await call(loadAuth(), await sign(proven, { key: otherKey }));
    assert.equal(res.status, 401);
    assert.deepEqual(Object.keys(res.jsonBody), ["error"]);
  });

  it("cannot reach a log through the error", async () => {
    hasAccount = false;
    const auth = loadAuth();
    const error = await auth.authenticateRequest(request(await sign(proven)), context).catch((e) => e);
    assert.equal(error.code, "no_account");
    assert.doesNotMatch(inspect(error, { showHidden: true, depth: 5 }) + JSON.stringify(error) + error.stack, /example\.com/i);
  });
});

describe("lib/auth server faults are 503, not a failed sign-in", () => {
  it("answers 503 auth_unavailable while the tenant metadata cannot be fetched, then recovers", async () => {
    for (const failure of ["network", "dropped", 500, 429]) {
      const auth = loadAuth();
      const token = await sign();
      metadata = failure;
      const down = await call(auth, token);
      assert.equal(down.status, 503, `metadata ${failure}`);
      assert.equal(down.jsonBody.code, "auth_unavailable");
      // The failure is not cached: the next request asks again and signs in.
      metadata = "ok";
      assert.equal((await call(auth, token)).status, 200, `recovery after ${failure}`);
    }
  });

  it("answers 503 when the signing keys cannot be fetched", async () => {
    jwksStatus = 500;
    const res = await call(loadAuth(), await sign());
    assert.equal(res.status, 503);
    assert.equal(res.jsonBody.code, "auth_unavailable");
  });

  it("answers 503 when the database is down", async () => {
    dbError = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    const res = await call(loadAuth(), await sign());
    assert.equal(res.status, 503);
    assert.equal(res.jsonBody.code, "auth_unavailable");
    assert.doesNotMatch(res.jsonBody.error, /ECONNREFUSED/);
  });

  it("fetches the metadata once for concurrent requests and keeps a good answer", async () => {
    const auth = loadAuth();
    const token = await sign();
    await Promise.all([call(auth, token), call(auth, token), call(auth, token)]);
    await call(auth, token);
    assert.equal(metadataCalls, 1);
  });
});
