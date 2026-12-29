import { it } from "node:test";
import assert from "node:assert/strict";
import { ACCOUNT_MENU_ENTRIES } from "./account-menu";

it("the account menu has the same words in the same order everywhere, Sign out last", () => {
  assert.deepEqual(ACCOUNT_MENU_ENTRIES.map((entry) => entry.label), ["Send feedback", "Privacy", "Terms", "Delete account", "Sign out"]);
});
