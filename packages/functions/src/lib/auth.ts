import { HttpRequest, HttpResponseInit, InvocationContext } from "@azure/functions";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { query, transaction } from "./db";
import { trackEvent, trackException } from "./telemetry";
import { isDevBypassEnabled, reportDevBypassRefusedIfNeeded } from "./runtime-env";
import { isEmailVerifiedClaim } from "./email-claims";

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
 *   extracts `oid` claim, and upserts the user by external_id.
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

async function resolveAuthenticatedUser(
  request: HttpRequest,
  context: InvocationContext
): Promise<AuthResult> {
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

  // Dev bypass mode
  if (isDevBypassEnabled()) {
    return handleDevBypass(token, context);
  }
  reportDevBypassRefusedIfNeeded();

  // Production B2C JWT validation
  return handleB2CToken(token, context);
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

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksUri: string | null = null;
let oidcConfigPromise: Promise<OidcConfig> | null = null;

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

async function discoverOidcConfig(
  tenant: string,
  context: InvocationContext
): Promise<OidcConfig> {
  const ciamWellKnownUrl = `https://${tenant}.ciamlogin.com/${tenant}.onmicrosoft.com/v2.0/.well-known/openid-configuration`;

  try {
    const response = await fetch(ciamWellKnownUrl);
    if (response.ok) {
      const body = (await response.json()) as {
        issuer?: string;
        jwks_uri?: string;
      };
      if (body.issuer && body.jwks_uri) {
        context.log("Auth OIDC: using ciamlogin.com metadata");
        return { issuer: body.issuer, jwksUri: body.jwks_uri };
      }
    } else {
      context.log(`Auth OIDC: ciam metadata unavailable (${response.status}), falling back`);
    }
  } catch (error) {
    context.log(`Auth OIDC: ciam metadata lookup failed, falling back (${String(error)})`);
  }

  context.log("Auth OIDC: using legacy b2clogin.com metadata");
  return toLegacyB2CConfig(tenant);
}

async function getOidcConfig(
  tenant: string,
  context: InvocationContext
): Promise<OidcConfig> {
  if (!oidcConfigPromise) {
    oidcConfigPromise = discoverOidcConfig(tenant, context);
  }
  return oidcConfigPromise;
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
  context: InvocationContext
): Promise<AuthResult> {
  const { externalId, email, role, emailVerified } = await verifyB2CToken(token, context);

  context.log(`Auth B2C: oid=${externalId} role=${role}`);

  const user = await getOrCreateUser(externalId, email, role, emailVerified);
  trackEvent("auth.success", { mode: "jwt", role, userId: user.userId });

  return { userId: user.userId, externalId, email, role: user.role, suspended: user.suspended };
}

/**
 * Resolve the caller's user id WITHOUT provisioning or updating anything: the token is verified
 * exactly like `authenticateRequest`, but the user is only looked up (linked identity first, then
 * the legacy `app_user.external_id`), never created, linked or touched. A token whose identity has
 * no user yet is an `AuthError` (401).
 *
 * For hot read paths that only need "who is this" (the private image proxy, #270 follow-up from
 * #283 review): `authenticateRequest` runs `getOrCreateUser`, a write transaction, on every call,
 * so a page of N private photos would otherwise run N write transactions. Dev bypass is already
 * a single read and is unchanged.
 */
export async function authenticateRequestReadOnly(
  request: HttpRequest,
  context: InvocationContext
): Promise<Pick<AuthResult, "userId">> {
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

  if (isDevBypassEnabled()) {
    const { userId } = rejectSuspended(await handleDevBypass(token, context));
    return { userId };
  }
  reportDevBypassRefusedIfNeeded();

  const { externalId } = await verifyB2CToken(token, context);
  const found = await findUserIdByExternalId(externalId);
  if (found === null) {
    trackEvent("auth.failure", { reason: "user_not_provisioned", mode: "jwt_read_only" });
    throw new AuthError("User not found");
  }
  return { userId: rejectSuspended(found).userId };
}

/** Read-only counterpart of the lookups at the start of `getOrCreateUserWithLinkedIdentities`. */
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
    // Same backward-compatible fallback as getOrCreateUser when the identities table is missing.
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
 * Upsert a user by external_id. Returns the local user_id.
 */
export async function getOrCreateUser(
  externalId: string,
  email?: string,
  role: EntraRole = "user",
  emailVerified = false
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
      return await getOrCreateUserWithLinkedIdentities(externalId, normalizedEmail, role);
    } catch (error: any) {
      // Backward-compatible fallback when the new table has not been migrated yet.
      if (error?.code === "42P01") {
        return getOrCreateUserLegacy(externalId, normalizedEmail, role);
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

async function getOrCreateUserWithLinkedIdentities(
  externalId: string,
  email: string | null,
  role: EntraRole
): Promise<ResolvedUser> {
  return transaction(async (client) => {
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

    let created = await insertNewUser(email || externalId);
    if (!created) {
      // Lost the race to create this external id (#525): a brand-new user's first page fires
      // several API calls at once and each one runs this transaction. The winner's row is
      // committed by now (ON CONFLICT waits for it), so read it and continue as a returning user.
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
              `INSERT INTO app_user (external_id, email, handle, role)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (external_id) DO NOTHING
               RETURNING user_id AS "userId", role`,
              [externalId, email, handle, role]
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
  });
}

async function getOrCreateUserLegacy(
  externalId: string,
  email: string | null,
  role: EntraRole
): Promise<ResolvedUser> {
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
 * Higher-order wrapper that authenticates the request before calling the handler.
 * The handler receives the resolved userId as a third parameter.
 *
 * Returns 401 JSON if authentication fails.
 */
export type AuthenticatedHandler = (
  request: HttpRequest,
  context: InvocationContext,
  userId: number,
  /** The authenticated caller, for a handler that needs the role (e.g. the capture frame cap's admin exemption). */
  auth?: AuthResult
) => Promise<HttpResponseInit>;

export type AdminHandler = AuthenticatedHandler;

export function withAuth(
  handler: AuthenticatedHandler
): (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit> {
  return async (request, context) => {
    try {
      const auth = await authenticateRequest(request, context);
      return handler(request, context, auth.userId, auth);
    } catch (error) {
      if (error instanceof AccountSuspendedError) {
        return accountSuspendedResponse();
      }
      if (error instanceof AuthError) {
        trackEvent("auth.failure", { wrapper: "withAuth", reason: error.message });
        return {
          status: 401,
          jsonBody: { error: error.message },
        };
      }
      context.error("Unexpected auth error:", error);
      trackException(error, { wrapper: "withAuth", reason: "unexpected_auth_error" });
      return {
        status: 401,
        jsonBody: { error: "Authentication failed" },
      };
    }
  };
}

export function withAdmin(
  handler: AdminHandler
): (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit> {
  return async (request, context) => {
    try {
      const auth = await authenticateRequest(request, context);
      if (auth.role !== "admin") {
        return {
          status: 403,
          jsonBody: { error: "Admin role required" },
        };
      }
      return handler(request, context, auth.userId);
    } catch (error) {
      if (error instanceof AccountSuspendedError) {
        return accountSuspendedResponse();
      }
      if (error instanceof AuthError) {
        trackEvent("auth.failure", { wrapper: "withAdmin", reason: error.message });
        return {
          status: 401,
          jsonBody: { error: error.message },
        };
      }
      context.error("Unexpected auth error:", error);
      trackException(error, { wrapper: "withAdmin", reason: "unexpected_auth_error" });
      return {
        status: 401,
        jsonBody: { error: "Authentication failed" },
      };
    }
  };
}
