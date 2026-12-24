import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  LEGAL_BETA_NOTE,
  LEGAL_LAST_UPDATED,
  contactSentence,
  contactSentenceText,
  formatLegalDate,
  parseContactEmail,
} from "./legal";

describe("formatLegalDate", () => {
  it("writes an ISO date in words", () => {
    assert.equal(formatLegalDate("2026-12-24"), "December 24, 2026");
    assert.equal(formatLegalDate("2027-01-05"), "January 5, 2027");
    assert.equal(formatLegalDate(" 2028-02-29 "), "February 29, 2028");
  });

  it("rejects anything that is not a real calendar date", () => {
    for (const value of ["", "2026-13-01", "2026-00-10", "2026-02-30", "2027-02-29", "2026-12-00", "24/12/2026", "2026-12-24T00:00:00Z"]) {
      assert.equal(formatLegalDate(value), null, value);
    }
  });

  it("can format the date the pages show", () => {
    assert.notEqual(formatLegalDate(LEGAL_LAST_UPDATED), null);
  });
});

describe("LEGAL_BETA_NOTE", () => {
  it("is one line that says invited beta", () => {
    assert.match(LEGAL_BETA_NOTE, /invited beta/);
    assert.ok(!LEGAL_BETA_NOTE.includes("\n"));
  });
});

describe("parseContactEmail", () => {
  it("accepts a plain address and trims it", () => {
    assert.equal(parseContactEmail("hello@example.com"), "hello@example.com");
    assert.equal(parseContactEmail("  first.last+beta@mail.example.co.uk \n"), "first.last+beta@mail.example.co.uk");
  });

  it("keeps hyphens inside a domain label", () => {
    assert.equal(parseContactEmail("hello@my-example.com"), "hello@my-example.com");
    assert.equal(parseContactEmail("hello@a.b2-c.example"), "hello@a.b2-c.example");
  });

  it("rejects a domain label that starts or ends with a hyphen", () => {
    for (const value of ["hello@-example.com", "hello@example-.com", "hello@example.-com", "hello@example.com-"]) {
      assert.equal(parseContactEmail(value), null, value);
    }
  });

  it("drops a mailto: prefix", () => {
    assert.equal(parseContactEmail("mailto:hello@example.com"), "hello@example.com");
    assert.equal(parseContactEmail("MAILTO: hello@example.com"), "hello@example.com");
  });

  it("is null when the variable is unset or blank", () => {
    assert.equal(parseContactEmail(undefined), null);
    assert.equal(parseContactEmail(null), null);
    assert.equal(parseContactEmail(""), null);
    assert.equal(parseContactEmail("   "), null);
  });

  it("is null for anything that is not one plain address", () => {
    for (const value of [
      "not-an-email",
      "hello@",
      "@example.com",
      "hello@example",
      "hello@@example.com",
      "a@example.com, b@example.com",
      "a@example.com b@example.com",
      "Name <hello@example.com>",
      "hello@example.com?subject=hi",
      "hello@example.com&bcc=x@example.com",
      "hello%40example.com",
      "hello..there@example.com",
      "hello@.example.com",
      "hello@example..com",
      ".hello@example.com",
      "hello.@example.com",
      "https://example.com/contact",
      "to-be-added",
    ]) {
      assert.equal(parseContactEmail(value), null, value);
    }
  });

  it("is null for an address longer than 254 characters", () => {
    assert.equal(parseContactEmail(`${"a".repeat(250)}@example.com`), null);
  });
});

describe("contactSentence", () => {
  it("names the address when one is configured", () => {
    const sentence = contactSentence("ask a question about this policy", "hello@example.com");
    assert.deepEqual(sentence, {
      before: "To ask a question about this policy, email ",
      email: "hello@example.com",
      after: ".",
    });
    assert.equal(contactSentenceText(sentence), "To ask a question about this policy, email hello@example.com.");
  });

  it("falls back to the beta invitation when no address is configured", () => {
    const sentence = contactSentence("ask a question about this policy", null);
    assert.equal(sentence.email, null);
    assert.equal(
      contactSentenceText(sentence),
      "To ask a question about this policy, reply to your beta invitation or ask the person who invited you."
    );
  });

  it("never leaves a dangling 'email' or a double full stop", () => {
    for (const email of ["hello@example.com", null]) {
      const text = contactSentenceText(contactSentence("ask us to delete it. ", email));
      assert.ok(!text.includes(".."), text);
      assert.ok(!/email\s*\.$/.test(text), text);
      assert.ok(text.startsWith("To ask us to delete it, "), text);
      assert.ok(text.endsWith("."), text);
    }
  });

  it("goes from an unset variable to the fallback sentence", () => {
    const text = contactSentenceText(contactSentence("reach us", parseContactEmail(undefined)));
    assert.equal(text, "To reach us, reply to your beta invitation or ask the person who invited you.");
  });
});
