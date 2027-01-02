import type { AdminUserDeleteErrorCode, AdminUserListItem } from "swatchwatch-shared";

/**
 * The pure parts of the admin "Delete account" dialog (#1214, `DELETE /api/users-admin/{id}`):
 * when the action is offered, what the admin is shown first, and what to say when it fails.
 */

type DeletableUser = Pick<AdminUserListItem, "userId" | "role" | "state">;

/**
 * Why this account cannot be deleted from the panel, or null when it can. The API refuses both
 * cases too (409 `cannot_modify_self`, 403 `admin_account`); this only saves the admin the try.
 */
export function deleteBlockedReason(user: DeletableUser, currentUserId: number | null): string | null {
  if (currentUserId !== null && user.userId === currentUserId) {
    return "You can’t delete your own account here.";
  }
  if (user.role === "admin" && user.state !== "suspended") {
    return "This account has the admin role, so it can’t be deleted. If its Entra user is gone, or is no longer an admin, suspend the account first.";
  }
  return null;
}

/**
 * True for an account whose stored role is still `admin`. The role is rewritten only when the
 * person signs in, so the API deletes such an account only when it is suspended and the admin
 * says the role is out of date (`staleAdminRole`).
 */
export function needsStaleAdminRoleWord(user: Pick<AdminUserListItem, "role">): boolean {
  return user.role === "admin";
}

/** The account as the admin must see it before deleting: who it is and how much goes with it. */
export function deleteAccountSummary(
  user: Pick<AdminUserListItem, "userId" | "displayName" | "email" | "handle" | "inventoryCount">
): { name: string; email: string; id: string; collection: string } {
  const handle = user.handle && user.handle !== user.email ? ` · ${user.handle}` : "";
  return {
    name: user.displayName ?? "No name yet",
    email: user.email ?? "No verified email",
    id: `#${user.userId}${handle}`,
    collection: `${user.inventoryCount} ${user.inventoryCount === 1 ? "polish" : "polishes"}`,
  };
}

/** The API has no account with that id: an earlier try went through, or another admin deleted it. */
export function isAlreadyDeleted(error: unknown): boolean {
  return (error as { status?: unknown } | null)?.status === 404;
}

export const ADMIN_DELETE_ROLLED_BACK_MESSAGE = "The account was not deleted. Nothing was removed. Try again.";

export const ADMIN_DELETE_UNCONFIRMED_MESSAGE =
  "We couldn’t confirm that the account was deleted. Refresh the list to see whether it is still there before you try again.";

/**
 * What to show when the delete request fails. A refusal (4xx) carries a message written for the
 * admin and is shown as it is. "Nothing was removed" is said only for the API's own
 * `delete_failed` answer; any other failure leaves the result unknown.
 */
export function adminDeleteErrorMessage(error: unknown): string {
  const status = (error as { status?: unknown } | null)?.status;
  const message = error instanceof Error ? error.message.trim() : "";
  if (typeof status === "number" && status >= 400 && status < 500 && message) return message;
  const code = (error as { body?: { code?: unknown } | null } | null)?.body?.code;
  const rolledBack: AdminUserDeleteErrorCode = "delete_failed";
  return code === rolledBack ? ADMIN_DELETE_ROLLED_BACK_MESSAGE : ADMIN_DELETE_UNCONFIRMED_MESSAGE;
}
