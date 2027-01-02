import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AdminUserListItem } from "swatchwatch-shared";
import {
  ADMIN_DELETE_ROLLED_BACK_MESSAGE,
  ADMIN_DELETE_UNCONFIRMED_MESSAGE,
  adminDeleteErrorMessage,
  deleteAccountSummary,
  deleteBlockedReason,
  isAlreadyDeleted,
  needsStaleAdminRoleWord,
} from "./admin-user-delete";

function buildUser(overrides: Partial<AdminUserListItem> = {}): AdminUserListItem {
  return {
    userId: 12,
    role: "user",
    linkedExternalIds: ["oid-12"],
    createdAt: "2026-01-01T00:00:00.000Z",
    inventoryCount: 0,
    submissionCount: 0,
    captureSessionCount: 0,
    state: "active",
    ...overrides,
  };
}

/** The shape `ApiError` has, without loading the API client. */
function apiError(status: number, message: string, body?: unknown): Error {
  return Object.assign(new Error(message), { status, body });
}

describe("admin delete account — when it is offered (#1214)", () => {
  it("offers it for another person's account, active or suspended", () => {
    assert.equal(deleteBlockedReason(buildUser(), 2), null);
    assert.equal(deleteBlockedReason(buildUser({ state: "suspended" }), 2), null);
    // Who is signed in is not known yet: the API still refuses an admin's own account.
    assert.equal(deleteBlockedReason(buildUser(), null), null);
  });

  it("never for your own account", () => {
    assert.match(deleteBlockedReason(buildUser({ userId: 2, role: "admin" }), 2) ?? "", /your own account/);
    assert.match(deleteBlockedReason(buildUser({ userId: 2, role: "admin", state: "suspended" }), 2) ?? "", /your own account/);
  });

  it("not for an active admin account, and says to suspend it first", () => {
    const reason = deleteBlockedReason(buildUser({ role: "admin" }), 2) ?? "";
    assert.match(reason, /admin role/);
    assert.match(reason, /suspend the account first/);
  });

  it("offers it for a suspended admin account, which then needs the admin's word on the role", () => {
    const suspendedAdmin = buildUser({ role: "admin", state: "suspended" });
    assert.equal(deleteBlockedReason(suspendedAdmin, 2), null);
    assert.equal(needsStaleAdminRoleWord(suspendedAdmin), true);
    assert.equal(needsStaleAdminRoleWord(buildUser()), false);
  });
});

describe("admin delete account — what the admin is shown first", () => {
  it("names the account by name, email and id, with the size of the collection", () => {
    assert.deepEqual(
      deleteAccountSummary(buildUser({ displayName: "Ada Lovelace", email: "ada@example.com", handle: "ada", inventoryCount: 41 })),
      { name: "Ada Lovelace", email: "ada@example.com", id: "#12 · ada", collection: "41 polishes" }
    );
  });

  it("says so when there is no name or email, and counts one polish as one", () => {
    assert.deepEqual(deleteAccountSummary(buildUser({ handle: "oid-12", inventoryCount: 1 })), {
      name: "No name yet",
      email: "No verified email",
      id: "#12 · oid-12",
      collection: "1 polish",
    });
  });

  it("leaves the handle out when it is the email address", () => {
    assert.equal(deleteAccountSummary(buildUser({ email: "ada@example.com", handle: "ada@example.com" })).id, "#12");
  });
});

describe("admin delete account — failures", () => {
  it("shows a refusal as the API worded it", () => {
    const refusal = apiError(403, "This account has the admin role, so it is not deleted.", { code: "admin_account" });
    assert.equal(adminDeleteErrorMessage(refusal), "This account has the admin role, so it is not deleted.");
    assert.equal(adminDeleteErrorMessage(apiError(409, "You cannot delete your own account here.")), "You cannot delete your own account here.");
  });

  it("says that nothing was removed only when the API said the delete was rolled back", () => {
    assert.equal(
      adminDeleteErrorMessage(apiError(500, "Failed to delete the account", { code: "delete_failed" })),
      ADMIN_DELETE_ROLLED_BACK_MESSAGE
    );
    assert.equal(adminDeleteErrorMessage(apiError(500, "Failed to delete the account", {})), ADMIN_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(adminDeleteErrorMessage(apiError(502, "Bad gateway")), ADMIN_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(adminDeleteErrorMessage(new TypeError("Failed to fetch")), ADMIN_DELETE_UNCONFIRMED_MESSAGE);
    assert.equal(adminDeleteErrorMessage(null), ADMIN_DELETE_UNCONFIRMED_MESSAGE);
  });

  it("counts a 404 as already deleted, and nothing else", () => {
    assert.equal(isAlreadyDeleted(apiError(404, "User not found")), true);
    assert.equal(isAlreadyDeleted(apiError(403, "no")), false);
    assert.equal(isAlreadyDeleted(new TypeError("Failed to fetch")), false);
    assert.equal(isAlreadyDeleted(null), false);
  });
});
