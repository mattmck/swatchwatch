import { accountDeleteErrorMessage, isDeleteConfirmationTyped } from "swatchwatch-shared";

/**
 * Self-serve account deletion on mobile (#539): the state of the `/account` screen and the order
 * of what happens around `DELETE /api/account`. Pure, so it is unit-tested in Node.
 *
 * Two confirmations stand in front of the request, as on the web: what will be deleted
 * (`warn` → Continue), then typing the confirmation word (`type` → Delete my account).
 */

export type AccountDeletionStep =
  | "warn"
  | "type"
  /** The request is in flight: nothing can be changed, cancelled or sent again. */
  | "deleting"
  /** The API confirmed the delete; the user is being signed out. */
  | "deleted"
  /** Deleted, but the session could not be cleared from this device: offer Sign out again. */
  | "sign-out-failed";

export interface AccountDeletionState {
  step: AccountDeletionStep;
  typed: string;
  error: string | null;
}

export type AccountDeletionAction =
  | { type: "continue"; isAdmin: boolean }
  | { type: "cancel" }
  | { type: "typed"; text: string }
  | { type: "submitted" }
  | { type: "failed"; message: string }
  | { type: "deleted" }
  | { type: "sign-out-failed" };

export const INITIAL_ACCOUNT_DELETION: AccountDeletionState = { step: "warn", typed: "", error: null };

/** True when "Delete my account" may send the request: second step, with the word typed. */
export function canSubmitDeletion(state: AccountDeletionState): boolean {
  return state.step === "type" && isDeleteConfirmationTyped(state.typed);
}

/** An action that does not belong to the current step changes nothing. */
export function accountDeletionReducer(state: AccountDeletionState, action: AccountDeletionAction): AccountDeletionState {
  switch (action.type) {
    case "continue":
      // The API refuses admins too; this only saves them the round trip.
      return state.step === "warn" && !action.isAdmin ? { step: "type", typed: "", error: null } : state;
    case "cancel":
      return state.step === "type" ? INITIAL_ACCOUNT_DELETION : state;
    case "typed":
      return state.step === "type" ? { ...state, typed: action.text } : state;
    case "submitted":
      return canSubmitDeletion(state) ? { ...state, step: "deleting", error: null } : state;
    case "failed":
      return state.step === "deleting" ? { ...state, step: "type", error: action.message } : state;
    case "deleted":
      return state.step === "deleting" || state.step === "sign-out-failed" ? { step: "deleted", typed: "", error: null } : state;
    case "sign-out-failed":
      return state.step === "deleted" ? { ...state, step: "sign-out-failed" } : state;
  }
}

/**
 * Sends the delete, then ends the session. The local copies and the session are only touched once
 * the API has confirmed the delete, so a refused or failed request leaves the user signed in.
 */
export async function runAccountDeletion(deps: {
  deleteAccount: () => Promise<unknown>;
  /** Ends the session: tokens, the stored session, cached lists, saved shelf and private photos. */
  signOut: () => Promise<void>;
  dispatch: (action: AccountDeletionAction) => void;
}): Promise<void> {
  deps.dispatch({ type: "submitted" });
  try {
    await deps.deleteAccount();
  } catch (error) {
    deps.dispatch({ type: "failed", message: accountDeleteErrorMessage(error) });
    return;
  }
  await signOutAfterDeletion(deps);
}

/** The sign-out half on its own, for the retry after `sign-out-failed`. */
export async function signOutAfterDeletion(deps: {
  signOut: () => Promise<void>;
  dispatch: (action: AccountDeletionAction) => void;
}): Promise<void> {
  deps.dispatch({ type: "deleted" });
  try {
    await deps.signOut();
  } catch {
    deps.dispatch({ type: "sign-out-failed" });
  }
}
