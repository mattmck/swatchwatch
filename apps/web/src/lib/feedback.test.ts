import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FEEDBACK_SUBJECT, feedbackMailto, pagePathOnly, parseFeedbackEmail } from "./feedback";

describe("parseFeedbackEmail", () => {
  it("accepts one plain address, trimmed, with or without a mailto: prefix", () => {
    assert.equal(parseFeedbackEmail("hello@example.com"), "hello@example.com");
    assert.equal(parseFeedbackEmail("  first.last+beta@mail.example.co.uk \n"), "first.last+beta@mail.example.co.uk");
    assert.equal(parseFeedbackEmail("hello@my-example.com"), "hello@my-example.com");
    assert.equal(parseFeedbackEmail("hello@a.b2-c.example"), "hello@a.b2-c.example");
    assert.equal(parseFeedbackEmail("mailto:hello@example.com"), "hello@example.com");
    assert.equal(parseFeedbackEmail("MAILTO: hello@example.com"), "hello@example.com");
  });

  it("is null when the variable is unset or blank", () => {
    for (const value of [undefined, null, "", "   "]) assert.equal(parseFeedbackEmail(value), null);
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
      "hello@-example.com",
      "hello@example-.com",
      "hello@example.-com",
      "hello@example.com-",
      "https://example.com/contact",
      "to-be-added",
      `${"a".repeat(250)}@example.com`,
    ]) {
      assert.equal(parseFeedbackEmail(value), null, value);
    }
  });
});

describe("pagePathOnly", () => {
  it("drops the query string and hash, and falls back to the root", () => {
    assert.equal(pagePathOnly("/polishes/"), "/polishes/");
    assert.equal(pagePathOnly("/polishes/detail/?id=42"), "/polishes/detail/");
    assert.equal(pagePathOnly("/polishes/#top"), "/polishes/");
    assert.equal(pagePathOnly(""), "/");
  });
});

describe("feedbackMailto", () => {
  it("encodes the subject and the body", () => {
    assert.equal(
      feedbackMailto("hello@example.com", "/polishes/"),
      "mailto:hello@example.com?subject=SwatchWatch%20beta%20feedback&body=%0D%0A%0D%0APage%3A%20%2Fpolishes%2F"
    );
  });

  it("decodes to two blank lines and then the page", () => {
    const url = new URL(feedbackMailto("hello@example.com", "/dashboard/"));
    assert.equal(url.searchParams.get("subject"), FEEDBACK_SUBJECT);
    assert.deepEqual(url.searchParams.get("body")?.split("\r\n"), ["", "", "Page: /dashboard/"]);
  });

  it("adds the build as a line after the page, and leaves it out when there is none", () => {
    const body = (buildId?: string) =>
      new URL(feedbackMailto("hello@example.com", "/polishes/", buildId)).searchParams.get("body")?.split("\r\n");
    assert.deepEqual(body("abc1234 (2026-12-25)"), ["", "", "Page: /polishes/", "Build: abc1234 (2026-12-25)"]);
    assert.deepEqual(body(), ["", "", "Page: /polishes/"]);
    assert.deepEqual(body(""), ["", "", "Page: /polishes/"]);
  });

  it("keeps a plus-tagged address and cannot be given extra headers by the path", () => {
    const url = new URL(feedbackMailto("beta+web@example.com", "/a&bcc=x@example.com"));
    assert.equal(decodeURIComponent(url.pathname), "beta+web@example.com");
    assert.deepEqual([...url.searchParams.keys()], ["subject", "body"]);
  });

  it("puts the address in as is and encodes an address-like string in the body", () => {
    assert.equal(
      feedbackMailto("beta+web@example.com", "/a@b.example/c@d.example"),
      "mailto:beta+web@example.com?subject=SwatchWatch%20beta%20feedback&body=%0D%0A%0D%0APage%3A%20%2Fa%40b.example%2Fc%40d.example"
    );
  });

  it("holds nothing beyond the subject and the page path (no query string, no user)", () => {
    const url = new URL(feedbackMailto("hello@example.com", "/polishes/detail/?id=42&token=secret"));
    assert.equal(url.searchParams.get("body")?.trim(), "Page: /polishes/detail/");
  });
});
