/**
 * Whether a verified Entra token proves that its email address belongs to the person signing in.
 * Pure: no database, no network. The caller has already checked signature, issuer, audience and
 * expiry, so every claim here was written by our own External ID tenant.
 *
 * Why it matters: only a proven address is stored on `app_user`, and only a stored address can
 * link a second sign-in method to an existing account (`getOrCreateUser` in `auth.ts`).
 */

function isTrueClaim(value: unknown): boolean {
  return value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
}

/**
 * True when our External ID tenant authenticated the person itself (an email-and-password
 * account), false when it relied on another identity provider (Google, Facebook, a Microsoft
 * account) or when the token is a legacy Azure AD B2C one.
 *
 * Entra records the provider that authenticated the person in `idp`, and leaves the claim out,
 * or sets it to the token's own issuer, when that provider is the tenant. A legacy B2C token
 * names its policy in `tfp` (or `acr`); there the provider claim is optional, so its absence
 * proves nothing and such a token is never local here.
 *
 * NOT YET SEEN on a federated token from our tenants: the dev email-and-password token has no
 * `idp`, and no Google or Facebook token could be captured. The MVP tenant offers email and
 * password only, so nothing depends on it today. Before Google or Facebook is offered again,
 * decode one of their access tokens and confirm it carries `idp`; without it a Facebook address
 * would count as proven (docs/agents/auth-telemetry-backups.md).
 */
export function isTenantLocalAccount(payload: Record<string, unknown>): boolean {
  if (payload.tfp !== undefined || isLegacyB2CPolicyName(payload.acr)) return false;
  const idp = payload.idp;
  if (idp === undefined || idp === null) return true;
  return typeof idp === "string" && idp.length > 0 && idp === payload.iss;
}

function isLegacyB2CPolicyName(value: unknown): boolean {
  return typeof value === "string" && value.trim().toLowerCase().startsWith("b2c_1");
}

/**
 * True when the token's `email` claim is the address the person signs in with.
 *
 * That is the address Entra checks: sign-up with email and password sends a one-time code to
 * it and creates the account only once the code is entered (seen on dev, 2026-12-24). The
 * `email` claim may instead come from the user's mail attribute, which an admin can edit
 * afterwards without any check, so an `email` that differs from the sign-in name is not proven. Nor is a
 * legacy `emails` list. An account the owner creates by hand in the portal passes too: nobody
 * is sent a code, but the owner typed the sign-in address.
 */
function emailIsSignInName(payload: Record<string, unknown>): boolean {
  if (payload.emails !== undefined) return false;
  const email = payload.email;
  const signInName = payload.preferred_username;
  if (typeof email !== "string" || typeof signInName !== "string") return false;
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 && normalized === signInName.trim().toLowerCase();
}

/**
 * True only when the address is proven:
 * - the standard `email_verified` claim is true, or
 * - Entra's `xms_edov` ("email domain owner verified") is true, which covers Google and
 *   Microsoft accounts, or
 * - the account is the tenant's own email-and-password account (`isTenantLocalAccount`) and
 *   the address is the one it signs in with (`emailIsSignInName`).
 *
 * The third case exists because `xms_edov` is false for those accounts: it reports who owns the
 * address's domain, not the code the tenant sends at sign-up, and no claim reports that check.
 * A Facebook address stays unproven: nobody verifies it, and `xms_edov` is never true for it.
 * Boolean and the strings "true"/"TRUE" are accepted for the two flags.
 */
export function isEmailVerifiedClaim(payload: Record<string, unknown>): boolean {
  return (
    isTrueClaim(payload.email_verified) ||
    isTrueClaim(payload.xms_edov) ||
    (isTenantLocalAccount(payload) && emailIsSignInName(payload))
  );
}
