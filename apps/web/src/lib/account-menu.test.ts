import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DELETE_ACCOUNT_ROUTE,
  PRIVACY_ROUTE,
  TERMS_ROUTE,
  accountDisplayName,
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

  it("lists every page, now that each one exists", () => {
    assert.deepEqual([PRIVACY_ROUTE, TERMS_ROUTE, DELETE_ACCOUNT_ROUTE], [
      { href: "/privacy", available: true },
      { href: "/terms", available: true },
      { href: "/account", available: true },
    ]);
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: true, canSignOut: true }))), [
      "feedback",
      "privacy",
      "terms",
      "delete-account",
      "sign-out",
    ]);
  });

  it("leaves out a page that is marked unavailable", () => {
    const items = allAccountMenuItems({ canSendFeedback: true, canSignOut: true }).map((item) =>
      item.id === "terms" ? { ...item, available: false } : item
    );
    assert.deepEqual(ids(availableItems(items)), ["feedback", "privacy", "delete-account", "sign-out"]);
  });

  it("leaves out feedback with no contact address, and sign out with no session to end", () => {
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: false, canSignOut: true }))), [
      "privacy",
      "terms",
      "delete-account",
      "sign-out",
    ]);
    assert.deepEqual(ids(availableItems(allAccountMenuItems({ canSendFeedback: true, canSignOut: false }))), [
      "feedback",
      "privacy",
      "terms",
      "delete-account",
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

describe("accountDisplayName", () => {
  it("uses the name claim when it is a real name", () => {
    assert.equal(accountDisplayName("Ada Lovelace", "ada@example.com"), "Ada Lovelace");
    assert.equal(accountDisplayName("  Ada  ", undefined), "Ada");
  });

  it("treats Entra's placeholder name as no name and falls back to the sign-in address", () => {
    assert.equal(accountDisplayName("unknown", "ada@example.com"), "ada@example.com");
    assert.equal(accountDisplayName("Unknown", "ada@example.com"), "ada@example.com");
    assert.equal(accountDisplayName(undefined, "ada@example.com"), "ada@example.com");
    assert.equal(accountDisplayName("   ", "ada@example.com"), "ada@example.com");
  });

  it("falls back to User when there is neither", () => {
    assert.equal(accountDisplayName("unknown", undefined), "User");
    assert.equal(accountDisplayName(undefined, ""), "User");
  });
});
