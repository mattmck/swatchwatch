/**
 * What a failed sign-in redirect means for the person looking at the screen (#578).
 *
 * `handleRedirectPromise` rejects with an MSAL error when Entra sends the browser back with
 * `error=…` instead of a code. This module turns that error into one of four outcomes and keeps
 * MSAL out of the picture, so it can be unit-tested:
 *
 * - `cancelled`: the person backed out. Nothing is shown.
 * - `not_invited`: Entra refused the account (sign-up is off in the tenant and the account does
 *   not exist, or it may not use this app). The invited-beta message is shown.
 * - `disabled`: the account exists but has been turned off in the directory.
 * - `failed`: anything else. A generic message with a retry is shown.
 *
 * Where the codes come from (Microsoft Learn, read 2026-12-24):
 *
 * - The OAuth `error` value `access_denied` is documented for the authorize endpoint as the
 *   resource owner denying consent, and the example response for it is a cancelled sign-in whose
 *   description carries no AADSTS number (identity-platform/v2-oauth2-auth-code-flow, "Error
 *   codes for authorization endpoint errors").
 * - The AADSTS numbers are from identity-platform/reference-error-codes. Entra sends the number at
 *   the start of `error_description` ("AADSTS50020: …") and, when its error lookup knows the code,
 *   in `error_uri` (`…/error?code=50020`), which MSAL exposes as `errorNo`. That shape was checked
 *   against the dev tenant with a `prompt=none` request (AADSTS50058).
 * - `user_cancelled` is MSAL's own client-side code (`BrowserAuthErrorCodes.userCancelled`).
 *
 * Microsoft's reference says AADSTS numbers can change and that apps should not depend on them.
 * So an unknown number only ever costs the specific wording: the person sees the generic message
 * instead. The numbers below were NOT confirmed against a real refused sign-up; the runbook in
 * `docs/agents/auth-telemetry-backups.md` has the owner check them on the dev tenant.
 */
import { parseContactEmail } from "swatchwatch-shared";

export type AuthFailureKind = "cancelled" | "not_invited" | "disabled" | "failed";

export interface AuthFailure {
  kind: AuthFailureKind;
  /** OAuth `error` value or MSAL client code, e.g. `access_denied`. For telemetry, never shown. */
  errorCode: string;
  /** MSAL `subError` (the response's `suberror`), when present. For telemetry, never shown. */
  subError: string;
  /** Digits of the Entra STS error (`50020` for AADSTS50020), or null when the error had none. */
  aadsts: string | null;
  /** Error class name (`ServerError`, `BrowserAuthError`, …). For telemetry, never shown. */
  errorName: string;
}

/** OAuth `error` value Entra documents for a person declining or cancelling. */
export const ACCESS_DENIED = "access_denied";

/** MSAL's client-side code for a cancelled interaction. */
export const MSAL_USER_CANCELLED = "user_cancelled";

/**
 * AADSTS numbers that mean "this account may not come in", from the Microsoft reference:
 *
 * - 50020 UserUnauthorized: the account from that identity provider does not exist in the tenant
 *   and cannot use the application. One Microsoft Q&A thread (a community answer about a custom
 *   OpenID Connect provider, not product documentation) reports this number for a federated
 *   sign-in with no account once sign-up is off. Whether Google and Facebook behave the same, and
 *   whether the browser is sent back to the app at all, is not confirmed.
 * - 16000 InteractionRequired: the same situation, under a second number.
 * - 50034 UserAccountNotFound: the account has to be added to the directory first.
 * - 51004 UserAccountNotInDirectory: the account is not in the directory.
 * - 50105 EntitlementGrantsNotFound: the user is not assigned to the app (the enterprise app has
 *   "Assignment required" on).
 */
export const NOT_INVITED_AADSTS: ReadonlySet<string> = new Set([
  "50020",
  "16000",
  "50034",
  "51004",
  "50105",
]);

/** 50057 UserDisabled: the account is turned off in the directory. */
export const DISABLED_AADSTS: ReadonlySet<string> = new Set(["50057"]);

/** 65004 UserDeclinedConsent: the person declined the consent prompt. */
export const CANCELLED_AADSTS: ReadonlySet<string> = new Set(["65004"]);

const AADSTS_IN_TEXT = /AADSTS(\d{3,10})/;
const SAFE_CODE = /^[A-Za-z0-9_.:-]{1,64}$/;

function readString(source: unknown, key: string): string {
  if (typeof source !== "object" || source === null) return "";
  const value = (source as Record<string, unknown>)[key];
  return typeof value === "string" ? value : "";
}

/** A code we are willing to send to telemetry: short and made of code characters only. */
function safeCode(value: string): string {
  if (value === "") return "";
  return SAFE_CODE.test(value) ? value : "other";
}

/**
 * The Entra STS number of an MSAL error: `errorNo` when MSAL parsed it from `error_uri`, else the
 * `AADSTS<digits>` prefix of the description. Only the digits are read; the rest of the
 * description can name the account and is never kept.
 */
export function aadstsNumberOf(error: unknown): string | null {
  const errorNo = readString(error, "errorNo").trim();
  if (/^\d{3,10}$/.test(errorNo)) return errorNo;
  const text = readString(error, "errorMessage") || readString(error, "message");
  return AADSTS_IN_TEXT.exec(text)?.[1] ?? null;
}

/**
 * Classifies whatever `handleRedirectPromise` rejected with. Order matters:
 *
 * 1. A cancel (MSAL `user_cancelled`, or AADSTS65004) shows nothing.
 * 2. A listed "may not come in" AADSTS number is the invited-beta case, whatever the OAuth
 *    `error` is. Only listed numbers: an invited person stopped by something else (53003
 *    conditional access, 50158 external security challenge, …) must not be told they were not
 *    invited.
 *    AADSTS50057 (a turned-off account) has its own message.
 * 3. `access_denied` with no AADSTS number is the documented cancelled-sign-in response. If a
 *    real refusal ever arrives in this shape it shows nothing; the runbook (step 7) says what to
 *    change then.
 * 4. Everything else (`access_denied` with an unlisted number, network, state mismatch, server
 *    errors, non-MSAL throws) is generic.
 */
export function classifyAuthError(error: unknown): AuthFailure {
  const errorCode = readString(error, "errorCode");
  const subError = readString(error, "subError");
  const aadsts = aadstsNumberOf(error);
  const base = {
    errorCode: safeCode(errorCode),
    subError: safeCode(subError),
    aadsts,
    errorName: safeCode(readString(error, "name")),
  };

  if (errorCode === MSAL_USER_CANCELLED || (aadsts !== null && CANCELLED_AADSTS.has(aadsts))) {
    return { kind: "cancelled", ...base };
  }
  if (aadsts !== null && NOT_INVITED_AADSTS.has(aadsts)) {
    return { kind: "not_invited", ...base };
  }
  if (aadsts !== null && DISABLED_AADSTS.has(aadsts)) {
    return { kind: "disabled", ...base };
  }
  if (errorCode === ACCESS_DENIED && aadsts === null) {
    return { kind: "cancelled", ...base };
  }
  return { kind: "failed", ...base };
}

/** App Insights event for a failed sign-in redirect: one per failure, cancels included. */
export const AUTH_SIGN_IN_FAILED_EVENT = "auth.sign_in_failed";

/**
 * Properties for `auth.sign_in_failed`: codes only. The error description is left out on purpose,
 * because Entra puts the account's email address in it.
 */
export function authFailureTelemetry(failure: AuthFailure): Record<string, string> {
  return {
    kind: failure.kind,
    error_code: failure.errorCode || "none",
    sub_error: failure.subError || "none",
    aadsts: failure.aadsts ?? "none",
    error_name: failure.errorName || "none",
  };
}

/**
 * The build-time contact address (`NEXT_PUBLIC_CONTACT_EMAIL`), or null when it is unset, blank or
 * not a single plain email address. A `mailto:` prefix is accepted and dropped. Optional: every
 * message below still reads properly without it.
 */
export const contactEmailFrom = parseContactEmail;

export interface AuthFailureCopy {
  title: string;
  body: string;
  /** A second paragraph for people who were invited; absent for the generic failure. */
  hint: string | null;
  /** Text before the contact address. With no address configured, `contactFallback` is the line. */
  contactLead: string | null;
  contactEmail: string | null;
  contactFallback: string | null;
  /** Main button. `dismiss` closes the notice (the sign-in button is behind it); `retry` signs in. */
  primaryAction: "dismiss" | "retry";
  primaryLabel: string;
  /** Second button, always a dismiss. Null when the main button already dismisses. */
  secondaryLabel: string | null;
}

/**
 * The words on screen for a failure, or null when nothing is shown (a cancel). No error code or
 * provider text ever appears here.
 */
export function authFailureCopy(
  kind: AuthFailureKind,
  contactEmail: string | null,
): AuthFailureCopy | null {
  if (kind === "cancelled") return null;

  if (kind === "not_invited") {
    return {
      title: "SwatchWatch is in an invited beta",
      body: "For now, sign-in is limited to people who have been invited, so we couldn't sign you in with that account.",
      hint: "If you were invited, enter the email address your invitation was sent to, and your password, on the sign-in page.",
      contactLead: contactEmail ? "Think this is a mistake, or want an invitation? Email" : null,
      contactEmail,
      contactFallback: contactEmail
        ? null
        : "Think this is a mistake? Reply to your invitation, or ask the person who invited you.",
      primaryAction: "dismiss",
      primaryLabel: "Back to sign-in",
      secondaryLabel: null,
    };
  }

  if (kind === "disabled") {
    return {
      title: "This account is turned off",
      body: "Your SwatchWatch sign-in has been turned off, so we couldn't sign you in.",
      hint: null,
      contactLead: contactEmail ? "Think this is a mistake? Email" : null,
      contactEmail,
      contactFallback: contactEmail ? null : "Think this is a mistake? Ask the person who invited you.",
      primaryAction: "dismiss",
      primaryLabel: "Back to sign-in",
      secondaryLabel: null,
    };
  }

  return {
    title: "We couldn't sign you in",
    body: "Something went wrong while signing you in. Nothing was lost. Please try again.",
    hint: null,
    contactLead: contactEmail ? "If it keeps happening, email" : null,
    contactEmail,
    contactFallback: null,
    primaryAction: "retry",
    primaryLabel: "Try again",
    secondaryLabel: "Not now",
  };
}
