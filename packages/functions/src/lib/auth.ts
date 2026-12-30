import { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { PoolClient } from "pg";
import { query, transaction } from "./db";
import { trackEvent, trackException } from "./telemetry";
import { isDevBypassEnabled, reportDevBypassRefusedIfNeeded } from "./runtime-env";
import { isEmailVerifiedClaim } from "./email-claims";
import { saveEmailChoice, type EmailChoice } from "./email/preferences";
import { isFeatureEnabled } from "./feature-flags";
import { mayStartAccount } from "./invitations";
import { NO_ACCOUNT_CODE, NOT_INVITED_CODE, type NoAccountErrorBody } from "swatchwatch-shared";

export interface AuthResult {
  userId: number;
  externalId: string;
  email?: string;
  role: string;
  /** True when an admin suspended the account (issue #45); `authenticateRequest` rejects it. */
  suspended?: boolean;
}

type EntraRole = "admin" | "user";

/**
 * Authenticate an incoming request.
 *
 * - **Dev bypass** (`AUTH_DEV_BYPASS=true` and NOT hosted in Azure): accepts `Bearer dev:<userId>`
 *   tokens. Looks up the user by user_id directly — local development only. When hosted in Azure
 *   (see `isHostedInAzure`) the flag is refused (logged once + `auth.dev_bypass_refused`) and the
 *   token goes through normal JWT validation, so `dev:*` tokens fail with 401.
 * - **Production** (Entra/B2C configured): validates JWT against tenant JWKS,
 *   extracts `oid` claim, and finds the account it belongs to. It never creates one: a sign-in
 *   without an account throws `NoAccountError` (401 `no_account`), so a tab or phone that was
 *   still signed in when its account was deleted cannot bring back an empty one. Only
 *   `createAccount` (`POST /api/account`) creates accounts.
 *
 * A suspended account (`app_user.suspended_at`, issue #45) throws `AccountSuspendedError`, which
 * `withAuth` / `withAdmin` turn into 403 `account_suspended`.
 */
export async function authenticateRequest(
  request: HttpRequest,
  context: InvocationContext
): Promise<AuthResult> {
  return rejectSuspended(await resolveAuthenticatedUser(request, context));
}

/**
 * Suspension is read as `(to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL` rather than the
 * bare column so the auth queries keep working (as "not suspended") on a database that has not
 * run migration 20261018180032156 yet: a missing column would abort the login transaction.
 */
function rejectSuspended<T extends { userId: number; suspended?: boolean }>(auth: T): T {
  if (auth.suspended) {
    trackEvent("auth.failure", { reason: "account_suspended", userId: auth.userId });
    throw new AccountSuspendedError();
  }
  return auth;
}

function bearerToken(request: HttpRequest): string {
  const authHeader = request.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    trackEvent("auth.failure", { reason: "missing_or_malformed_authorization_header" });
    throw new AuthError("Missing or malformed Authorization header");
  }

  const token = authHeader.substring(7);
  if (!token) {
    trackEvent("auth.failure", { reason: "empty_token" });
    throw new AuthError("Empty token");
  }
  return token;
}

async function resolveAuthenticatedUser(
  request: HttpRequest,
  context: InvocationContext
): Promise<AuthResult> {
  const token = bearerToken(request);

  // Dev bypass mode
  if (isDevBypassEnabled()) {
    return handleDevBypass(token, context);
  }
  reportDevBypassRefusedIfNeeded();

  // Production B2C JWT validation
  return handleB2CToken(token, context);
}

/** What a person gives when they start an account. */
export interface AccountStart {
  displayName: string;
  emailChoice?: EmailChoice | null;
}

/**
 * Create the account of a sign-in that has none, because the person asked for it. The only place
 * an `app_user` row is created, and only for an invited address (`NotInvitedError`, #1177). Safe to repeat and to run in parallel: a sign-in that already has
 * an account gets that one, with its stored name unchanged and the email choice saved (#1081).
 * Account and choice are one transaction. Dev bypass creates nothing: it looks its user up and saves
 * the choice.
 */
export async function createAccount(
  request: HttpRequest,
  context: InvocationContext,
  start: AccountStart
): Promise<AuthResult> {
  const token = bearerToken(request);
  if (isDevBypassEnabled()) {
    const auth = rejectSuspended(await handleDevBypass(token, context));
    const { emailChoice } = start;
    if (emailChoice) await transaction((client) => saveEmailChoice(client, auth.userId, emailChoice));
    return auth;
  }
  reportDevBypassRefusedIfNeeded();
  return rejectSuspended(await handleB2CToken(token, context, start));
}

async function handleDevBypass(
  token: string,
  context: InvocationContext
): Promise<AuthResult> {
  const match = token.match(/^dev:(\d+)$/);
  if (!match) {
    trackEvent("auth.failure", { reason: "invalid_dev_token_format", mode: "dev_bypass" });
    throw new AuthError("Invalid dev token format. Expected: dev:<userId>");
  }

  const userId = parseInt(match[1], 10);
  context.log(`Auth dev bypass: userId=${userId}`);

  const result = await (async () => {
    try {
      return await query<{
        user_id: number;
        external_id: string;
        email: string | null;
        role: string;
        suspended?: boolean;
      }>(
        `SELECT user_id, external_id, email, COALESCE(role, 'user') AS role,
                (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended
         FROM app_user
         WHERE user_id = $1`,
        [userId]
      );
    } catch (error: any) {
      // Backward-compatible fallback when role column doesn't exist yet.
      if (error?.code === "42703") {
        return query<{
          user_id: number;
          external_id: string;
          email: string | null;
          role: string;
          suspended?: boolean;
        }>(
          `SELECT user_id, external_id, email, 'user'::text AS role FROM app_user WHERE user_id = $1`,
          [userId]
        );
      }
      throw error;
    }
  })();

  if (result.rows.length === 0) {
    trackEvent("auth.failure", { reason: "dev_user_not_found", mode: "dev_bypass", userId });
    throw new AuthError(`Dev user ${userId} not found`);
  }

  const user = result.rows[0];
  const resolvedUserId = toAuthUserId(user.user_id);
  trackEvent("auth.success", { mode: "dev_bypass", role: user.role, userId: resolvedUserId });
  return {
    userId: resolvedUserId,
    externalId: user.external_id || `dev-user-${userId}`,
    email: user.email || undefined,
    role: user.role,
    suspended: user.suspended === true,
  };
}

/** How long "this tenant has no CIAM metadata" is believed before asking again. */
const LEGACY_CONFIG_TTL_MS = 5 * 60 * 1000;
const DISCOVERY_TIMEOUT_MS = 10_000;
/** Allowed difference between this host's clock and the identity provider's. */
const CLOCK_TOLERANCE_SECONDS = 60;

/**
 * `jose` error codes that mean the token itself is no good (401). Anything else thrown while
 * verifying (keys endpoint down or timing out, unusable key set, network) is our fault, not the
 * caller's, and is answered 503.
 */
const TOKEN_ERROR_CODES: ReadonlySet<string> = new Set([
  "ERR_JWT_EXPIRED",
  "ERR_JWT_CLAIM_VALIDATION_FAILED",
  "ERR_JWT_INVALID",
  "ERR_JWS_INVALID",
  "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
  "ERR_JOSE_ALG_NOT_ALLOWED",
  "ERR_JOSE_NOT_SUPPORTED",
  "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
]);

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksUri: string | null = null;
let oidcCache: { config: OidcConfig; expiresAt: number } | null = null;
let oidcLookup: Promise<OidcConfig> | null = null;

interface OidcConfig {
  issuer: string;
  jwksUri: string;
}

const toLegacyB2CConfig = (tenant: string): OidcConfig => ({
  issuer: `https://${tenant}.b2clogin.com/${tenant}.onmicrosoft.com/v2.0`,
  jwksUri: `https://${tenant}.b2clogin.com/${tenant}.onmicrosoft.com/discovery/v2.0/keys`,
});

const toIssuerCandidates = (issuer: string): string[] => {
  const normalized = issuer.endsWith("/") ? issuer.slice(0, -1) : issuer;
  return [normalized, `${normalized}/`];
};

/**
 * Read the tenant's OpenID metadata. A transient failure (network, timeout, 408, 429, 5xx) throws,
 * so it is never remembered: caching a fallback here once locked everyone out until the host
 * restarted (#669). Only a definite "not there" answer falls back to the legacy B2C endpoints.
 */
async function discoverOidcConfig(
  tenant: string,
  context: InvocationContext
): Promise<{ config: OidcConfig; cacheForMs: number }> {
  const ciamWellKnownUrl = `https://${tenant}.ciamlogin.com/${tenant}.onmicrosoft.com/v2.0/.well-known/openid-configuration`;

  const response = await fetch(ciamWellKnownUrl, { signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS) });
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    throw new Error(`Auth OIDC: ciam metadata unavailable (${response.status})`);
  }

  if (response.ok) {
    // A body that is not JSON means "no metadata here"; a dropped or timed-out one is a failure.
    const body = (await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      throw error;
    })) as { issuer?: string; jwks_uri?: string } | null;
    if (body?.issuer && body.jwks_uri) {
      context.log("Auth OIDC: using ciamlogin.com metadata");
      return { config: { issuer: body.issuer, jwksUri: body.jwks_uri }, cacheForMs: Infinity };
    }
  }

  context.log(`Auth OIDC: no ciam metadata (${response.status}), using legacy b2clogin.com`);
  // An unusable 200 is more likely a glitch than a B2C tenant: ask again next time.
  return { config: toLegacyB2CConfig(tenant), cacheForMs: response.ok ? 0 : LEGACY_CONFIG_TTL_MS };
}

async function getOidcConfig(
  tenant: string,
  context: InvocationContext
): Promise<OidcConfig> {
  if (oidcCache && Date.now() < oidcCache.expiresAt) return oidcCache.config;
  // Concurrent requests share one lookup; it is forgotten once settled, so a failure is retried.
  oidcLookup ??= discoverOidcConfig(tenant, context)
    .then(({ config, cacheForMs }) => {
      oidcCache = { config, expiresAt: Date.now() + cacheForMs };
      return config;
    })
    .finally(() => {
      oidcLookup = null;
    });
  return oidcLookup;
}

interface VerifiedB2CClaims {
  externalId: string;
  email?: string;
  role: EntraRole;
  emailVerified: boolean;
}

/** Verify a B2C/Entra JWT (signature, issuer, audience, expiry) and extract the identity claims. */
async function verifyB2CToken(token: string, context: InvocationContext): Promise<VerifiedB2CClaims> {
  const tenant = process.env.AZURE_AD_B2C_TENANT;
  const clientId = process.env.AZURE_AD_B2C_CLIENT_ID;

  if (!tenant || !clientId) {
    trackEvent("auth.failure", { reason: "b2c_not_configured", mode: "jwt" });
    throw new AuthError("Azure AD B2C not configured");
  }

  const oidcConfig = await getOidcConfig(tenant, context);
  if (!jwks || jwksUri !== oidcConfig.jwksUri) {
    jwks = createRemoteJWKSet(new URL(oidcConfig.jwksUri));
    jwksUri = oidcConfig.jwksUri;
  }

  const validAudiences = [clientId, `api://${clientId}`];
  const { payload } = await jwtVerify(token, jwks, {
    issuer: toIssuerCandidates(oidcConfig.issuer),
    audience: validAudiences,
    algorithms: ["RS256"],
    requiredClaims: ["exp"],
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
  }).catch((error: { code?: string; claim?: string }) => {
    if (!error.code || !TOKEN_ERROR_CODES.has(error.code)) throw error;
    trackEvent("auth.failure", { reason: "token_rejected", code: error.code, claim: error.claim ?? "", mode: "jwt" });
    throw new AuthError("Your sign-in is no longer valid. Sign in again.");
  });

  const externalId = (payload.oid as string | undefined) || (payload.sub as string | undefined);
  if (!externalId) {
    trackEvent("auth.failure", { reason: "missing_oid_or_sub_claim", mode: "jwt" });
    throw new AuthError("Token missing oid/sub claim");
  }

  const email = (payload.emails as string[] | undefined)?.[0]
    || (payload.email as string | undefined);
  return {
    externalId,
    email,
    role: resolveEntraRole(payload.roles),
    emailVerified: isEmailVerifiedClaim(payload),
  };
}

async function handleB2CToken(
  token: string,
  context: InvocationContext,
  start?: AccountStart
): Promise<AuthResult> {
  const { externalId, email, role, emailVerified } = await verifyB2CToken(token, context);

  context.log(`Auth B2C: oid=${externalId} role=${role}`);

  const user = await findOrLinkUser(externalId, email, role, emailVerified, start);
  trackEvent("auth.success", { mode: "jwt", role, userId: user.userId });

  return { userId: user.userId, externalId, email, role: user.role, suspended: user.suspended };
}

/**
 * Resolve the caller's user id WITHOUT provisioning or updating anything: the token is verified
 * exactly like `authenticateRequest`, but the user is only looked up (linked identity first, then
 * the legacy `app_user.external_id`), never linked or touched. A token whose identity has no
 * account is a `NoAccountError` (401).
 *
 * For hot read paths that only need "who is this" (the private image proxy, #270 follow-up from
 * #283 review): `authenticateRequest` runs `findOrLinkUser`, which writes at least once an hour, so
 * a page of N private photos could otherwise run N write transactions. Dev bypass is already
 * a single read and is unchanged.
 */
export async function authenticateRequestReadOnly(
  request: HttpRequest,
  context: InvocationContext
): Promise<Pick<AuthResult, "userId">> {
  const token = bearerToken(request);

  if (isDevBypassEnabled()) {
    const { userId } = rejectSuspended(await handleDevBypass(token, context));
    return { userId };
  }
  reportDevBypassRefusedIfNeeded();

  const { externalId } = await verifyB2CToken(token, context);
  const found = await findUserIdByExternalId(externalId);
  if (found === null) {
    trackEvent("auth.failure", { reason: "no_account", mode: "jwt_read_only" });
    throw new NoAccountError();
  }
  return { userId: rejectSuspended(found).userId };
}

/** Read-only counterpart of the lookups at the start of `resolveUserWithLinkedIdentities`. */
async function findUserIdByExternalId(
  externalId: string
): Promise<{ userId: number; suspended: boolean } | null> {
  type Row = { userId: unknown; suspended?: boolean };
  const legacyLookup = () =>
    query<Row>(
      `SELECT user_id AS "userId", (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended
       FROM app_user
       WHERE external_id = $1
       LIMIT 1`,
      [externalId]
    );

  let result;
  try {
    result = await query<Row>(
      `SELECT app_user.user_id AS "userId", (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended
       FROM app_user
       WHERE app_user.user_id = COALESCE(
         (SELECT uei.user_id
          FROM user_external_identities uei
          WHERE uei.external_id = $1
          LIMIT 1),
         (SELECT user_id FROM app_user WHERE external_id = $1 LIMIT 1)
       )`,
      [externalId]
    );
  } catch (error: any) {
    // Same backward-compatible fallback as findOrLinkUser when the identities table is missing.
    if (error?.code !== "42P01") throw error;
    result = await legacyLookup();
  }

  const row = result.rows[0];
  if (!row || row.userId === null || row.userId === undefined) return null;
  return { userId: toAuthUserId(row.userId), suspended: row.suspended === true };
}

// The rule for when a token's email counts as proven lives in ./email-claims (pure, unit-tested).
export { isEmailVerifiedClaim };

function resolveEntraRole(rolesClaim: unknown): EntraRole {
  const roles = Array.isArray(rolesClaim)
    ? rolesClaim.filter((role): role is string => typeof role === "string")
    : typeof rolesClaim === "string"
      ? [rolesClaim]
      : [];

  return roles.some((role) => role.toLowerCase() === "admin") ? "admin" : "user";
}

/** Local account resolved for a sign-in: id, effective role and suspension state (#45). */
interface ResolvedUser {
  userId: number;
  role: string;
  suspended?: boolean;
}

/**
 * The signed-in account when a call has nothing to write (#727): the identity is linked, its email and
 * role are the ones in the token, and `last_seen_at` is under an hour old. Null otherwise, and the
 * caller then runs the write transaction. Read from the database on every call, never remembered in
 * memory: a suspended, merged or deleted account is seen on the very next request.
 */
async function findUnchangedUser(
  externalId: string,
  email: string | null,
  role: EntraRole
): Promise<ResolvedUser | null> {
  const result = await query<ResolvedUser & { email: string | null; identityEmail: string | null; seenRecently: boolean }>(
    `SELECT app_user.user_id AS "userId",
            to_jsonb(app_user.*) ->> 'role' AS role,
            (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended,
            app_user.email,
            uei.email AS "identityEmail",
            uei.last_seen_at > now() - interval '1 hour' AS "seenRecently"
     FROM user_external_identities uei
     INNER JOIN app_user ON app_user.user_id = uei.user_id
     WHERE uei.external_id = $1`,
    [externalId]
  );
  const user = result.rows[0];
  if (!user || user.seenRecently !== true || user.role !== role) return null;
  // A token without a proven email changes neither stored address.
  if (email !== null && (user.email !== email || user.identityEmail !== email)) return null;
  return { userId: user.userId, role: user.role, suspended: user.suspended === true };
}

/**
 * The account of a verified sign-in: the one its external id is linked to, or the one with the same
 * proven email, which it is then linked to. Without either it throws `NoAccountError`, unless
 * `start` is given: then the account is created with that name. Only `createAccount` passes it.
 * Writes only when something changed, the account was last seen over an hour ago
 * (`findUnchangedUser`) or `start` carries an email choice.
 */
export async function findOrLinkUser(
  externalId: string,
  email?: string,
  role: EntraRole = "user",
  emailVerified = false,
  start?: AccountStart
): Promise<ResolvedUser> {
  // An unverified email is attacker-controllable (anyone can claim any address at some
  // identity providers), so it is never trusted: it cannot link accounts, and it is not
  // stored either (a stored unverified address would let the claimant squat the address
  // and later capture the real owner's login via the email match).
  const claimedEmail = normalizeEmail(email);
  if (claimedEmail && !emailVerified) {
    trackEvent("auth.email_link_skipped", { reason: "email_unverified" });
  }
  const normalizedEmail = emailVerified ? claimedEmail : null;

  const user = await (async () => {
    try {
      const unchanged = start?.emailChoice ? null : await findUnchangedUser(externalId, normalizedEmail, role);
      return unchanged ?? (await resolveUserWithLinkedIdentities(externalId, normalizedEmail, role, start));
    } catch (error: any) {
      // Backward-compatible fallback when the new table has not been migrated yet.
      if (error?.code === "42P01") {
        return resolveUserLegacy(externalId, normalizedEmail, role, start);
      }
      throw error;
    }
  })();
  return { ...user, userId: toAuthUserId(user.userId) };
}

/**
 * `app_user.user_id` is BIGINT, which node-postgres returns as a string (no int8 type parser is
 * registered). Coerce it at the auth boundary so `AuthResult.userId` really is a number: strict
 * comparisons against it (e.g. image proxy owner checks) would otherwise never match.
 */
function toAuthUserId(raw: unknown): number {
  const userId = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    trackEvent("auth.failure", { reason: "invalid_user_id" });
    throw new AuthError("Resolved user id is not a positive integer");
  }
  return userId;
}

function normalizeEmail(email?: string): string | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

async function resolveUserWithLinkedIdentities(
  externalId: string,
  email: string | null,
  role: EntraRole,
  start?: AccountStart
): Promise<ResolvedUser> {
  let accountCreated = false;
  const user = await transaction(async (client) => {
    const found = await findOrCreate(client);
    if (start?.emailChoice) {
      // Before the choice is written: a suspended account may change nothing.
      rejectSuspended(found);
      await saveStartChoice(client, toAuthUserId(found.userId), start.emailChoice);
    }
    return found;
  });
  if (accountCreated) trackEvent("account.created");
  return user;

  async function findOrCreate(client: PoolClient): Promise<ResolvedUser> {
    const linkedIdentity = await client.query<{ userId: number }>(
      `SELECT u.user_id AS "userId"
       FROM user_external_identities uei
       INNER JOIN app_user u ON u.user_id = uei.user_id
       WHERE uei.external_id = $1
       LIMIT 1`,
      [externalId]
    );

    if (linkedIdentity.rows.length > 0) {
      return updateUserAndTouchIdentity(linkedIdentity.rows[0].userId, externalId, email, role);
    }

    const legacyExternalId = await client.query<{ userId: number }>(
      `SELECT user_id AS "userId"
       FROM app_user
       WHERE external_id = $1
       LIMIT 1`,
      [externalId]
    );

    if (legacyExternalId.rows.length > 0) {
      return updateUserAndTouchIdentity(legacyExternalId.rows[0].userId, externalId, email, role);
    }

    if (email) {
      // Acquire a transaction-scoped advisory lock on a hash of the normalized email
      // so that concurrent first-time logins with the same address are serialized.
      // The lock is released automatically when the transaction commits or rolls back.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [email]);

      const emailMatch = await client.query<{ userId: number }>(
        `SELECT user_id AS "userId"
         FROM app_user
         WHERE lower(email) = lower($1)
         ORDER BY user_id ASC
         LIMIT 1
         FOR UPDATE`,
        [email]
      );

      if (emailMatch.rows.length > 0) {
        return updateUserAndTouchIdentity(emailMatch.rows[0].userId, externalId, email, role);
      }
    }

    const invited = await mayStartAccount(client, email, role);
    if (!start) throw noAccount(email, invited);
    if (!invited) throw notInvited();
    const { displayName } = start;

    let created = await insertNewUser(email || externalId);
    if (!created) {
      // Lost the race to create this external id (#525): a double tap, or two tabs. The winner's row
      // is committed by now (ON CONFLICT waits for it), so read it and continue as a returning user.
      const raced = await client.query<{ userId: number }>(
        `SELECT user_id AS "userId"
         FROM app_user
         WHERE external_id = $1
         LIMIT 1`,
        [externalId]
      );
      if (raced.rows.length > 0) {
        trackEvent("auth.user_create_race", {});
        return updateUserAndTouchIdentity(raced.rows[0].userId, externalId, email, role);
      }
      // No row for this external id, so the conflict was on `handle`: another account already
      // has this address as its handle without having it as its email (an admin-edited handle,
      // or an account whose email changed since). Sign-in must not fail on that: fall back to
      // the external id, as for an account with no email. The email is still stored.
      if (email) {
        created = await insertNewUser(externalId);
        if (created) trackEvent("auth.handle_taken", {});
      }
      if (!created) {
        throw new Error("app_user insert conflicted but no row exists for the external id");
      }
    }

    await upsertExternalIdentity(created.userId, externalId, email);
    accountCreated = true;

    return {
      userId: created.userId,
      role: created.role || role,
    };

    /**
     * Insert the app_user row with the given handle, or return null when a concurrent request
     * for the same external id created it first, or when the handle is taken. `ON CONFLICT (external_id) DO NOTHING` covers the usual case; the
     * savepoint also absorbs a 23505 raised by another unique index (`handle` defaults to the
     * same value) when both inserts pass the conflict pre-check together, and lets the
     * pre-`role`-column fallback (42703) retry without aborting the transaction.
     */
    async function insertNewUser(handle: string): Promise<{ userId: number; role: string | null } | null> {
      await client.query("SAVEPOINT app_user_insert");
      try {
        const inserted = await (async () => {
          try {
            return await client.query<{ userId: number; role: string | null }>(
              `INSERT INTO app_user (external_id, email, handle, role, display_name)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (external_id) DO NOTHING
               RETURNING user_id AS "userId", role`,
              [externalId, email, handle, role, displayName]
            );
          } catch (error: any) {
            if (error?.code === "42703") {
              await client.query("ROLLBACK TO SAVEPOINT app_user_insert");
              return client.query<{ userId: number; role: string | null }>(
                `INSERT INTO app_user (external_id, email, handle)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (external_id) DO NOTHING
                 RETURNING user_id AS "userId", 'user'::text AS role`,
                [externalId, email, handle]
              );
            }
            throw error;
          }
        })();
        await client.query("RELEASE SAVEPOINT app_user_insert");
        return inserted.rows[0] ?? null;
      } catch (error: any) {
        if (error?.code === "23505") {
          await client.query("ROLLBACK TO SAVEPOINT app_user_insert");
          return null;
        }
        throw error;
      }
    }

    async function updateUserAndTouchIdentity(
      userId: number,
      nextExternalId: string,
      nextEmail: string | null,
      nextRole: EntraRole
    ): Promise<ResolvedUser> {
      const updated = await (async () => {
        try {
          return await client.query<{ role: string | null; suspended?: boolean }>(
            `UPDATE app_user
             SET
               email = COALESCE($2, app_user.email),
               role = $3
             WHERE user_id = $1
             RETURNING role, (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended`,
            [userId, nextEmail, nextRole]
          );
        } catch (error: any) {
          if (error?.code === "42703") {
            return client.query<{ role: string | null; suspended?: boolean }>(
              `UPDATE app_user
               SET email = COALESCE($2, app_user.email)
               WHERE user_id = $1
               RETURNING 'user'::text AS role`,
              [userId, nextEmail]
            );
          }
          throw error;
        }
      })();

      // The account was deleted after the lookup above (the update waited for that commit).
      if (updated.rows.length === 0) throw noAccount(email);

      await upsertExternalIdentity(userId, nextExternalId, nextEmail);

      return {
        userId,
        role: updated.rows[0]?.role || nextRole,
        suspended: updated.rows[0]?.suspended === true,
      };
    }

    async function upsertExternalIdentity(
      userId: number,
      linkedExternalId: string,
      linkedEmail: string | null
    ): Promise<void> {
      await client.query(
        `INSERT INTO user_external_identities (user_id, external_id, email, last_seen_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (external_id) DO UPDATE
         SET
           user_id = EXCLUDED.user_id,
           email = COALESCE(EXCLUDED.email, user_external_identities.email),
           last_seen_at = now()`,
        [userId, linkedExternalId, linkedEmail]
      );
    }
  }
}

/**
 * Saves the choice made with the start of an account; a failure undoes the start. Rethrown without
 * its SQLSTATE: `findOrLinkUser` would take a 42P01 from here for a database without linked
 * identities, and create the account after all.
 */
async function saveStartChoice(client: PoolClient, userId: number, choice: EmailChoice): Promise<void> {
  try {
    await saveEmailChoice(client, userId, choice);
  } catch (error) {
    throw new Error("Saving the email choice of a new start failed", { cause: error });
  }
}

async function resolveUserLegacy(
  externalId: string,
  email: string | null,
  role: EntraRole,
  start?: AccountStart
): Promise<ResolvedUser> {
  if (!start) {
    const known = await query(`SELECT 1 FROM app_user WHERE external_id = $1`, [externalId]);
    if (known.rows.length === 0) throw noAccount(email);
  } else {
    const known = await query(`SELECT 1 FROM app_user WHERE external_id = $1`, [externalId]);
    if (known.rows.length === 0 && !(await mayStartAccount({ query }, email, role))) throw notInvited();
  }
  const result = await (async () => {
    try {
      return await query<{ user_id: number; role: string | null; suspended?: boolean }>(
        `INSERT INTO app_user (external_id, email, handle, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (external_id) DO UPDATE
         SET
           email = COALESCE(EXCLUDED.email, app_user.email),
           role = EXCLUDED.role
         RETURNING user_id, role, (to_jsonb(app_user.*) ->> 'suspended_at') IS NOT NULL AS suspended`,
        [externalId, email, email || externalId, role]
      );
    } catch (error: any) {
      if (error?.code === "42703") {
        return query<{ user_id: number; role: string | null; suspended?: boolean }>(
          `INSERT INTO app_user (external_id, email, handle)
           VALUES ($1, $2, $3)
           ON CONFLICT (external_id) DO UPDATE SET email = COALESCE(EXCLUDED.email, app_user.email)
           RETURNING user_id, 'user'::text AS role`,
          [externalId, email, email || externalId]
        );
      }
      throw error;
    }
  })();

  return {
    userId: result.rows[0].user_id,
    role: result.rows[0].role || role,
    suspended: result.rows[0].suspended === true,
  };
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

/** A good sign-in that has no account: never started one, or it was deleted. */
export class NoAccountError extends AuthError {
  readonly code = NO_ACCOUNT_CODE;
  /** Private, so that logging or serializing the error cannot show the address. */
  readonly #provenEmail: string | null;

  /** `invited`: false when starting an account would be refused; true also when that was not checked. */
  constructor(
    provenEmail: string | null = null,
    readonly invited = true
  ) {
    super("There is no SwatchWatch account for this sign-in.");
    this.name = "NoAccountError";
    this.#provenEmail = provenEmail;
  }

  /** The address the caller's own verified token proves, by the rule for storing one. */
  provenEmail(): string | null {
    return this.#provenEmail;
  }
}

/** `provenEmail`: the token's address if it may be stored, else null. Only ever sent to that caller. */
function noAccount(provenEmail: string | null, invited = true): NoAccountError {
  trackEvent("auth.failure", { reason: "no_account", mode: "jwt" });
  return new NoAccountError(provenEmail, invited);
}

/** `POST /api/account` by a sign-in whose proven address is not on the invite list (#1177). */
export class NotInvitedError extends AuthError {
  readonly code = NOT_INVITED_CODE;

  constructor() {
    super("SwatchWatch is in an invited beta, and this email address has not been invited.");
    this.name = "NotInvitedError";
  }
}

function notInvited(): NotInvitedError {
  trackEvent("auth.failure", { reason: "not_invited", mode: "jwt" });
  return new NotInvitedError();
}

/** The account was suspended by an admin (issue #45). The wrappers answer 403, not 401. */
export class AccountSuspendedError extends AuthError {
  readonly code = "account_suspended";

  constructor() {
    super("Account suspended");
    this.name = "AccountSuspendedError";
  }
}

/** 403 body for a suspended account: the token is valid, the account may not use the API. */
export function accountSuspendedResponse(): HttpResponseInit {
  return {
    status: 403,
    jsonBody: { error: "Account suspended", code: "account_suspended" },
  };
}

/**
 * 503 body for "the sign-in could not be checked" (identity provider or database unreachable).
 * Not a 401: the caller's sign-in may be perfectly good, and asking them to sign in again would not help.
 */
export function authUnavailableResponse(): HttpResponseInit {
  return {
    status: 503,
    jsonBody: {
      error: "SwatchWatch can't check your sign-in right now. Try again in a moment.",
      code: "auth_unavailable",
    },
  };
}

/** The response for anything thrown while authenticating: 403 suspended or not invited, 401 bad sign-in or no account, 503 our fault. */
export function authFailureResponse(
  error: unknown,
  context: InvocationContext,
  wrapper: "withAuth" | "withAdmin" | "createAccount"
): HttpResponseInit {
  if (error instanceof AccountSuspendedError) {
    return accountSuspendedResponse();
  }
  if (error instanceof NotInvitedError) {
    return { status: 403, jsonBody: { error: error.message, code: error.code }, headers: { "Cache-Control": "private, no-store" } };
  }
  if (error instanceof NoAccountError) {
    // 401, not 403: a client that does not know the code then ends its session.
    const body: NoAccountErrorBody = { error: error.message, code: error.code };
    const emailChoiceFor = isFeatureEnabled("email") ? error.provenEmail() : null;
    if (emailChoiceFor) body.emailChoiceFor = emailChoiceFor;
    if (!error.invited) body.invited = false;
    return { status: 401, jsonBody: body, headers: { "Cache-Control": "private, no-store" } };
  }
  if (error instanceof AuthError) {
    trackEvent("auth.failure", { wrapper, reason: error.message });
    return { status: 401, jsonBody: { error: error.message } };
  }
  context.error("Unexpected auth error:", error);
  trackException(error, { wrapper, reason: "unexpected_auth_error" });
  return authUnavailableResponse();
}

/**
 * Higher-order wrapper that authenticates the request before calling the handler.
 * The handler receives the resolved userId as a third parameter.
 *
 * Returns 401 JSON if authentication fails, 503 if it could not be checked.
 */
export type AuthenticatedHandler = (
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  /** The authenticated caller, for a handler that needs the role (e.g. the capture frame cap's admin exemption). */
  auth?: AuthResult
) => Promise<HttpResponseInit>;

export type AdminHandler = AuthenticatedHandler;

/** A signed-in answer is one person's: no cache may keep it, unless the handler chose its own rule. */
function neverStored(response: HttpResponseInit): HttpResponseInit {
  const headers = response.headers;
  const chosen = headers && new Headers(headers as ConstructorParameters<typeof Headers>[0]).has("cache-control");
  if (chosen) return response;
  return { ...response, headers: { ...(headers as Record<string, string> | undefined), "Cache-Control": "private, no-store" } };
}

export function withAuth(
  handler: AuthenticatedHandler
): (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit> {
  return async (request, context) => {
    let auth: Awaited<ReturnType<typeof authenticateRequest>>;
    try {
      auth = await authenticateRequest(request, context);
    } catch (error) {
      return authFailureResponse(error, context, "withAuth");
    }
    return neverStored(await handler(request, context, auth.userId, auth));
  };
}

export function withAdmin(
  handler: AdminHandler
): (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit> {
  return async (request, context) => {
    let auth: Awaited<ReturnType<typeof authenticateRequest>>;
    try {
      auth = await authenticateRequest(request, context);
    } catch (error) {
      return authFailureResponse(error, context, "withAdmin");
    }
    if (auth.role !== "admin") {
      return {
        status: 403,
        jsonBody: { error: "Admin role required" },
      };
    }
    return neverStored(await handler(request, context, auth.userId));
  };
}
