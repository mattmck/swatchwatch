/**
 * The signed-in user's own account (`/api/account`): profile (#701) and self-serve deletion (#539).
 */

/** The value `DeleteAccountRequest.confirm` must carry, exactly. The web page asks the user to type it. */
export const ACCOUNT_DELETE_CONFIRMATION = "DELETE";

/**
 * Shown by the API response and the UI: the sign-in identity is not deleted, and nothing creates a
 * new account unless the person asks for one (`POST /api/account`).
 */
export const ACCOUNT_DELETE_IDENTITY_NOTE =
  "Your sign-in itself is not deleted. If you sign in again, you can start a new, empty account.";

/**
 * `code` of the 401 any signed-in route answers when the sign-in is good but has no account: it
 * never started one, or it was deleted, here or on another device.
 */
export const NO_ACCOUNT_CODE = "no_account";

/** True for the API error (`ApiError`, web or mobile) that carries `NO_ACCOUNT_CODE`. */
export function isNoAccountError(error: unknown): boolean {
  const { status, body } = (error ?? {}) as { status?: unknown; body?: { code?: unknown } | null };
  return status === 401 && body?.code === NO_ACCOUNT_CODE;
}

/** Body of that 401. */
export interface NoAccountErrorBody {
  error: string;
  code: typeof NO_ACCOUNT_CODE;
  /**
   * The address the caller's own sign-in proves, so the client can ask about email when the account
   * is started. Left out while site email is off, when the sign-in proves none, and by
   * `POST /api/auth/validate`: then do not ask.
   */
  emailChoiceFor?: string;
  /**
   * Only ever `false` (#1177): the sign-in proves no address on the invite list, so starting an
   * account would be refused with 403 `not_invited`. Left out by `POST /api/auth/validate`.
   */
  invited?: false;
}

/** Body of `DELETE /api/account`. A missing or different `confirm` is a 400 and deletes nothing. */
export interface DeleteAccountRequest {
  confirm: typeof ACCOUNT_DELETE_CONFIRMATION;
}

/** `code` values of the error bodies `DELETE /api/account` answers with. */
export type DeleteAccountErrorCode =
  /** 400: `confirm` is missing or is not `ACCOUNT_DELETE_CONFIRMATION`. */
  | "confirmation_required"
  /** 403: admin accounts are not deleted through this route. */
  | "admin_account"
  /** 409: the account still owns admin bottle-eval samples, or frames in another admin's sample. */
  | "owns_admin_data"
  /** 500: the database transaction was rolled back, so nothing was deleted. */
  | "delete_failed";

/**
 * 200 body of `DELETE /api/account`. The database rows are gone when this is returned.
 * `mediaPending` counts the private photo blobs known to be still in storage after the request
 * (each once); the daily orphan-media sweep retries those, so it is normally 0.
 */
export interface DeleteAccountResponse {
  deleted: true;
  /** `ACCOUNT_DELETE_IDENTITY_NOTE`. */
  message: string;
  mediaPending: number;
}

export const DISPLAY_NAME_MAX_LENGTH = 60;

/** What a person said about the optional emails (#1081). Important emails are always sent. */
export interface EmailPreferences {
  welcome: boolean;
  newsletter: boolean;
}

/** Where a choice about email was made. */
export type EmailChoiceSource = "first_sign_in" | "account_page";

/** Which text about email the screens show; stored with each choice. Change it when that text changes. */
export const EMAIL_WORDING_VERSION = "2026-12-28";

/** `GET` / `POST` / `PATCH /api/account` 200 body. */
export interface AccountProfile {
  userId: number;
  /** Only an address the sign-in proved; null when it proved none. Never typed by the user. */
  email: string | null;
  /** Null until a name is stored; the web app then asks for one. */
  displayName: string | null;
  /** Null until a choice is made. Left out while site email is off: then do not ask or show it. */
  emailPreferences?: EmailPreferences | null;
}

/** Body of `POST /api/account`, which starts an account. A choice counts as `first_sign_in`. */
export interface AccountCreateRequest {
  displayName: string;
  emailPreferences?: EmailPreferences;
  /** `EMAIL_WORDING_VERSION`, with `emailPreferences`. */
  emailWordingVersion?: string;
}

/**
 * Body of `PATCH /api/account`: a name, choices about email, or both. While site email is off a no
 * still turns a stored yes off, a yes is ignored, and the answer leaves `emailPreferences` out.
 */
export interface AccountProfileUpdateRequest {
  displayName?: string;
  emailPreferences?: EmailPreferences;
  /** Required with `emailPreferences`. */
  emailChoiceSource?: EmailChoiceSource;
  /** `EMAIL_WORDING_VERSION`, with `emailPreferences`. */
  emailWordingVersion?: string;
}

const MAX_RAW_NAME_LENGTH = 1_000;

// Control characters, and the bidirectional overrides that can reorder the text around a name.
const UNSAFE_NAME_CHARACTERS = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

/**
 * A name fit to store and show, trimmed with runs of spaces collapsed, or null. Null for anything
 * that is not a name: empty, over `DISPLAY_NAME_MAX_LENGTH`, no letter or digit, an email address,
 * or "unknown" (what Entra stores when sign-up collected no name).
 */
export function normalizeDisplayName(value: unknown): string | null {
  // Checked before normalizing: NFC on a very long run of combining marks blocks for seconds.
  if (typeof value !== "string" || value.length > MAX_RAW_NAME_LENGTH) return null;
  const name = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!name || Array.from(name).length > DISPLAY_NAME_MAX_LENGTH) return null;
  if (UNSAFE_NAME_CHARACTERS.test(name) || !/[\p{L}\p{N}]/u.test(name)) return null;
  if (name.toLowerCase() === "unknown" || /^\S+@\S+\.\S+$/.test(name)) return null;
  return name;
}
