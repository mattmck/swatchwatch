import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DELETE_ACCOUNT_ROUTE,
  PRIVACY_ROUTE,
  TERMS_ROUTE,
  accountInitials,
  allAccountMenuItems,
  availableItems,
} from "./account-menu";

const ids = (items: ReturnType<typeof allAccountMenuItems>) => items.map((item) => item.id);

describe("account menu items", () => {
  it("lists every item in order, sign out last", () => {
    const items = allAccountMenuItems({ canSendFeedback: true, canSignOut: true });
    assert.deepEqual(ids(items), ["feedback", "privacy", "terms", "delete-account", "sign-out"]);
    assert.deepEqual(items.map((item) => item.label), [
      "Send feedback",
      "Privacy",
      "Terms",
      "Delete account",
      "Sign out",
    ]);
  });

  it("gives each item either an href or an action, never both", () => {
    for (const item of allAccountMenuItems({ canSendFeedback: true, canSignOut: true })) {
      assert.notEqual(item.href === undefined, item.action === undefined, item.id);
    }
  });

  it("leaves out the pages that do not exist yet", () => {
    assert.deepEqual([PRIVACY_ROUTE, TERMS_ROUTE, DELETE_ACCOUNT_ROUTE], [
      { href: "/privacy", available: true },
      { href: "/terms", available: true },
      { href: "/account", available: false },
    ]);
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: true, canSignOut: true }))), [
      "feedback",
      "privacy",
      "terms",
      "sign-out",
    ]);
  });

  it("shows a page in its place once it is marked available", () => {
    const items = allAccountMenuItems({ canSendFeedback: true, canSignOut: true }).map((item) =>
      item.id === "delete-account" ? { ...item, available: true } : item
    );
    assert.deepEqual(ids(availableItems(items)), ["feedback", "privacy", "terms", "delete-account", "sign-out"]);
  });

  it("leaves out feedback with no contact address, and sign out with no session to end", () => {
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: false, canSignOut: true }))), [
      "privacy",
      "terms",
      "sign-out",
    ]);
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: true, canSignOut: false }))), [
      "feedback",
      "privacy",
      "terms",
    ]);
  });
});

describe("accountInitials", () => {
  it("takes at most two initials", () => {
    assert.equal(accountInitials("Ada Lovelace"), "AL");
    assert.equal(accountInitials("  ada  "), "A");
    assert.equal(accountInitials("Ada King Lovelace"), "AK");
    assert.equal(accountInitials(""), "");
  });

  it("keeps characters outside the basic plane whole", () => {
    assert.equal(accountInitials("𠮷田 太郎"), "𠮷太");
    assert.equal(accountInitials("𠮷 𠮷 𠮷"), "𠮷𠮷");
  });
});
