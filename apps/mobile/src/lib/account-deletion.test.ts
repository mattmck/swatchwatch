import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ACCOUNT_DELETE_UNCONFIRMED_MESSAGE, ACCOUNT_NOT_DELETED_MESSAGE } from "swatchwatch-shared";
import {
  accountDeletionReducer,
  canSubmitDeletion,
  INITIAL_ACCOUNT_DELETION,
  runAccountDeletion,
  signOutAfterDeletion,
  type AccountDeletionAction,
  type AccountDeletionState,
} from "./account-deletion";

function reduce(actions: AccountDeletionAction[], from: AccountDeletionState = INITIAL_ACCOUNT_DELETION) {
  return actions.reduce(accountDeletionReducer, from);
}

const READY = reduce([
  { type: "continue", isAdmin: false },
  { type: "typed", text: "Delete" },
]);

/** The client's `ApiError`, without importing the client (it needs React Native). */
function apiError(status: number, message: string, body?: unknown): Error {
  return Object.assign(new Error(message), { status, body });
}

/** Runs the flow from the ready state and records what was called, in order. */
async function run(deps: { deleteAccount?: () => Promise<unknown>; signOut?: () => Promise<void> } = {}) {
  let state = READY;
  const steps: string[] = [];
  const calls: string[] = [];
  const dispatch = (action: AccountDeletionAction) => {
    state = accountDeletionReducer(state, action);
    steps.push(state.step);
  };
  const signOut = async () => {
    calls.push("signOut");
    await deps.signOut?.();
  };
  await runAccountDeletion({
    deleteAccount: async () => {
      calls.push("delete");
      await deps.deleteAccount?.();
    },
    signOut,
    dispatch,
  });
  return { state, steps, calls, dispatch, getState: () => state };
}

describe("account deletion steps", () => {
  it("needs both confirmations before it can be sent", () => {
    assert.equal(canSubmitDeletion(INITIAL_ACCOUNT_DELETION), false);
    const typing = reduce([{ type: "continue", isAdmin: false }]);
    assert.equal(typing.step, "type");
    assert.equal(canSubmitDeletion(typing), false);
    assert.equal(canSubmitDeletion(reduce([{ type: "typed", text: "DELET" }], typing)), false);
    assert.equal(canSubmitDeletion(READY), true);
  });

  it("cannot skip the first step by typing or submitting", () => {
    assert.deepEqual(reduce([{ type: "typed", text: "DELETE" }, { type: "submitted" }]), INITIAL_ACCOUNT_DELETION);
  });

  it("does not let an admin start", () => {
    assert.deepEqual(reduce([{ type: "continue", isAdmin: true }]), INITIAL_ACCOUNT_DELETION);
  });

  it("forgets the typed word on cancel", () => {
    assert.deepEqual(reduce([{ type: "cancel" }], READY), INITIAL_ACCOUNT_DELETION);
  });

  it("cannot be cancelled, edited or sent again while the request is in flight", () => {
    const deleting = reduce([{ type: "submitted" }], READY);
    assert.equal(deleting.step, "deleting");
    assert.equal(canSubmitDeletion(deleting), false);
    assert.equal(
      reduce([{ type: "cancel" }, { type: "typed", text: "" }, { type: "submitted" }], deleting),
      deleting,
    );
  });
});

describe("runAccountDeletion", () => {
  it("signs out only after the API confirmed the delete", async () => {
    const { calls, steps } = await run();
    assert.deepEqual(calls, ["delete", "signOut"]);
    assert.deepEqual(steps, ["deleting", "deleted"]);
  });

  it("stays signed in and shows the API's own message when it refuses", async () => {
    const message = "This account still owns bottle-eval samples or frames. An admin must delete them first.";
    const { calls, state } = await run({
      deleteAccount: () => Promise.reject(apiError(409, message, { error: message, code: "owns_admin_data" })),
    });
    assert.deepEqual(calls, ["delete"]);
    assert.deepEqual(state, { step: "type", typed: "Delete", error: message });
    assert.equal(canSubmitDeletion(state), true);
  });

  it("says nothing was removed only when the API reports its rollback", async () => {
    const rolledBack = await run({
      deleteAccount: () => Promise.reject(apiError(500, "Failed to delete account", { code: "delete_failed" })),
    });
    assert.equal(rolledBack.state.error, ACCOUNT_NOT_DELETED_MESSAGE);
    // Status 0: the client got no answer, so the delete may have gone through.
    const offline = await run({ deleteAccount: () => Promise.reject(apiError(0, "Can't reach SwatchWatch")) });
    assert.equal(offline.state.error, ACCOUNT_DELETE_UNCONFIRMED_MESSAGE);
    assert.deepEqual(offline.calls, ["delete"]);
  });

  it("clears an earlier error when trying again", () => {
    const failed = reduce([{ type: "submitted" }, { type: "failed", message: "No." }], READY);
    assert.equal(failed.error, "No.");
    assert.equal(reduce([{ type: "submitted" }], failed).error, null);
  });

  it("offers sign out again when clearing the session fails, without deleting twice", async () => {
    const result = await run({ signOut: () => Promise.reject(new Error("keychain")) });
    assert.equal(result.state.step, "sign-out-failed");
    await signOutAfterDeletion({ signOut: async () => undefined, dispatch: result.dispatch });
    assert.equal(result.getState().step, "deleted");
    assert.deepEqual(result.calls, ["delete", "signOut"]);
  });
});
