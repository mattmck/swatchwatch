import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseContactEmail } from "./contact-email";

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
