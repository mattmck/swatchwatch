import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { normalizeInviteEmail, parseInviteList } from "./invitations";

describe("parseInviteList", () => {
  it("reads one per line, separated lists, names and repeats", () => {
    assert.deepEqual(parseInviteList("Ann@Example.com\n bo@example.com, cy@example.com;ann@example.com\r\n\n\"Lee, Dee\" <dee@example.com>\neve f@example.com."), {
      emails: ["ann@example.com", "bo@example.com", "cy@example.com", "dee@example.com", "f@example.com"],
      invalid: [],
    });
  });

  it("names what is not an address, so nobody is left out unnoticed", () => {
    assert.deepEqual(parseInviteList("Ann\nbo@example\ncy@@example.com\ndee@example.com"), {
      emails: ["dee@example.com"],
      invalid: ["Ann", "bo@example", "cy@@example.com"],
    });
    assert.deepEqual(parseInviteList(" \n,;"), { emails: [], invalid: [] });
  });
});

describe("normalizeInviteEmail", () => {
  it("refuses what could be read as two addresses or a header", () => {
    for (const value of [null, 3, "", "a@b", "a b@example.com", "a@example.com,b@example.com", "a@example.com\nBcc: x", "a@example..com", `${"a".repeat(250)}@example.com`]) {
      assert.equal(normalizeInviteEmail(value), null, String(value));
    }
    assert.equal(normalizeInviteEmail(" Ann+Polish@Mail.Example.com "), "ann+polish@mail.example.com");
  });
});
