import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { feedbackMail, parseContactEmail } from "./contact-email";

describe("parseContactEmail", () => {
  it("accepts one plain address, trimmed, with or without a mailto: prefix", () => {
    assert.equal(parseContactEmail(" first.last+beta@mail.example.co.uk\n"), "first.last+beta@mail.example.co.uk");
    assert.equal(parseContactEmail("MAILTO: hello@example.com"), "hello@example.com");
  });

  it("is null when unset, blank or anything that could add mailto: headers", () => {
    for (const value of [undefined, null, " ", "hello@example", "a@example.com,b@example.com", "a@example.com?bcc=b@example.com", "a..b@example.com"]) {
      assert.equal(parseContactEmail(value), null, String(value));
    }
  });
});

it("feedbackMail leaves two lines to write in, then says what it is about", () => {
  const url = new URL(feedbackMail("a@b.test", ["Page: /polishes", "Build: 1 & 2"]));
  assert.equal(url.protocol + url.pathname, "mailto:a@b.test");
  assert.equal(url.searchParams.get("subject"), "SwatchWatch beta feedback");
  assert.equal(url.searchParams.get("body"), "\r\n\r\nPage: /polishes\r\nBuild: 1 & 2");
});
