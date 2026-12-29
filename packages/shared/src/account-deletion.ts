/**
 * What the web and mobile delete-account screens share (#539): the typed confirmation and what to
 * say when `DELETE /api/account` fails.
 */
import { ACCOUNT_DELETE_CONFIRMATION, type DeleteAccountErrorCode } from "./types/account";

interface AccountHas {
  /** The feature `storagePlaces` is on for the user: only then has the app shown any places. */
  storagePlaces: boolean;
}

/** What goes with the account, line by line: the first question of both apps. */
export function deletedWithAccount({ storagePlaces }: AccountHas): string[] {
  return [
    "Your collection and wishlist",
    ...(storagePlaces ? ["The places you keep them in"] : []),
    "Your mani log and wear history",
    "Your nail and mani photos",
    "Your saved looks, and every wishlist or look link you shared",
  ];
}

/** The same in one sentence, for the page that leads to the question. */
export function accountDeletionText({ storagePlaces }: AccountHas): string {
  const places = storagePlaces ? "the places you keep them in, " : "";
  return `Permanently deletes your collection, wishlist, ${places}mani log, photos, saved looks and shared links. It cannot be undone.`;
}

/** True when the typed text is the confirmation word. Case and outer spaces are forgiven: phone keyboards capitalise only the first letter. */
export function isDeleteConfirmationTyped(input: string): boolean {
  return input.trim().toUpperCase() === ACCOUNT_DELETE_CONFIRMATION;
}

/** Shown only when the API itself said the delete was rolled back (500 `delete_failed`). */
export const ACCOUNT_NOT_DELETED_MESSAGE = "We couldn't delete your account. Nothing was removed. Please try again.";

/**
 * Shown when the request failed without the API saying what happened: no answer (the connection
 * dropped, possibly after the delete went through) or an error page from something in between.
 */
export const ACCOUNT_DELETE_UNCONFIRMED_MESSAGE =
  "We couldn't confirm that your account was deleted. Please try again.";

/**
 * What to show when the delete request fails. A refusal (4xx) carries a message written for users
 * and is shown as it is. "Nothing was removed" is said only for the API's own `delete_failed`
 * answer; any other failure leaves the result unknown, and trying again is safe either way.
 */
export function accountDeleteErrorMessage(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const message = error instanceof Error ? error.message.trim() : "";
  if (typeof status === "number" && status >= 400 && status < 500 && message) return message;
  const code = (error as { body?: { code?: unknown } | null } | null)?.body?.code;
  const rolledBack: DeleteAccountErrorCode = "delete_failed";
  return code === rolledBack ? ACCOUNT_NOT_DELETED_MESSAGE : ACCOUNT_DELETE_UNCONFIRMED_MESSAGE;
}
