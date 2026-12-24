/**
 * Self-serve account deletion (`DELETE /api/account`, #539).
 */

/** The value `DeleteAccountRequest.confirm` must carry, exactly. The web page asks the user to type it. */
export const ACCOUNT_DELETE_CONFIRMATION = "DELETE";

/**
 * Shown by the API response and the UI: the sign-in identity is not deleted. "Using SwatchWatch
 * again", not "signing in again": a browser tab, the installed app or the phone app that is still
 * signed in gets the new account on its next request, without a sign-in.
 */
export const ACCOUNT_DELETE_IDENTITY_NOTE =
  "Your sign-in itself is not deleted. Using SwatchWatch again with it starts a new, empty account.";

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
