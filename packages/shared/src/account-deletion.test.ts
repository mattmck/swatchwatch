import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_DELETE_UNCONFIRMED_MESSAGE,
  ACCOUNT_NOT_DELETED_MESSAGE,
  accountDeleteErrorMessage,
  accountDeletionText,
  deletedWithAccount,
  isDeleteConfirmationTyped,
} from "./account-deletion";

describe("what goes with the account", () => {
  it("names the places only for somebody who has them, in the list and in the sentence", () => {
    for (const storagePlaces of [true, false]) {
      assert.equal(deletedWithAccount({ storagePlaces }).includes("The places you keep them in"), storagePlaces);
      assert.equal(accountDeletionText({ storagePlaces }).includes("the places you keep them in"), storagePlaces);
    }
    assert.deepEqual(deletedWithAccount({ storagePlaces: false }).length, 4);
    assert.equal(
      accountDeletionText({ storagePlaces: false }),
      "Permanently deletes your collection, wishlist, mani log, photos, saved looks and shared links. It cannot be undone."
    );
  });
});

describe("isDeleteConfirmationTyped", () => {
  it("accepts only the word, in any case and with outer spaces", () => {
    for (const typed of ["DELETE", "Delete", " delete "]) assert.equal(isDeleteConfirmationTyped(typed), true, typed);
    for (const typed of ["", "DELET", "DELETE!", "DEL ETE"]) assert.equal(isDeleteConfirmationTyped(typed), false, typed);
  });
});

describe("accountDeleteErrorMessage", () => {
  const error = (status: number, message: string, body?: unknown) => Object.assign(new Error(message), { status, body });

  it("shows a refusal's own message, and claims a rollback only when the API reports one", () => {
    assert.equal(accountDeleteErrorMessage(error(403, "Admin accounts cannot be deleted here.")), "Admin accounts cannot be deleted here.");
    assert.equal(accountDeleteErrorMessage(error(500, "Failed", { code: "delete_failed" })), ACCOUNT_NOT_DELETED_MESSAGE);
    for (const unknown of [error(500, "Failed"), error(0, "No answer"), new TypeError("Failed to fetch"), null]) {
      assert.equal(accountDeleteErrorMessage(unknown), ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    }
  });
});
