/**
 * Self-serve account deletion (`DELETE /api/account`, #539).
 */

/** The value `DeleteAccountRequest.confirm` must carry, exactly. The web page asks the user to type it. */
export const ACCOUNT_DELETE_CONFIRMATION = "DELETE";

/** One plain sentence, shown by the API response and the UI: the sign-in identity is not deleted. */
export const ACCOUNT_DELETE_IDENTITY_NOTE =
  "Your sign-in itself is not deleted, so signing in again starts a new, empty account.";

/** Body of `DELETE /api/account`. A missing or different `confirm` is a 400 and deletes nothing. */
export interface DeleteAccountRequest {
  confirm: typeof ACCOUNT_DELETE_CONFIRMATION;
}

/** `code` values of the 4xx bodies `DELETE /api/account` answers with. */
export type DeleteAccountErrorCode =
  /** 400: `confirm` is missing or is not `ACCOUNT_DELETE_CONFIRMATION`. */
  | "confirmation_required"
  /** 403: admin accounts are not deleted through this route. */
  | "admin_account"
  /** 409: the account still owns admin bottle-eval samples. */
  | "owns_admin_data";

/**
 * 200 body of `DELETE /api/account`. The database rows are gone when this is returned.
 * `mediaPending` counts private photos whose blob could not be deleted during the request; the
 * daily orphan-media sweep retries those, so it is normally 0.
 */
export interface DeleteAccountResponse {
  deleted: true;
  /** `ACCOUNT_DELETE_IDENTITY_NOTE`. */
  message: string;
  mediaPending: number;
}
