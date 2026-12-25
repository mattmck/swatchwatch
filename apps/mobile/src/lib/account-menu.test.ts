import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountMenuItems } from "./account-menu";
import { feedbackMailto } from "./feedback";
import { parseWebOrigin, webPageUrl } from "./web-pages";

describe("accountMenuItems", () => {
  it("lists the web menu's entries in its order", () => {
    const items = accountMenuItems({ contactEmail: "hello@example.com", webOrigin: "https://example.com" });
    assert.deepEqual(
      items.map((item) => item.label),
      ["Send feedback", "Privacy", "Terms", "Delete account", "Sign out"],
    );
  });

  it("leaves out feedback without a contact address", () => {
    const ids = accountMenuItems({ contactEmail: null, webOrigin: "https://example.com" }).map((item) => item.id);
    assert.deepEqual(ids, ["privacy", "terms", "delete-account", "sign-out"]);
  });

  it("leaves out the web pages without a web site, never delete account or sign out", () => {
    const ids = accountMenuItems({ contactEmail: null, webOrigin: null }).map((item) => item.id);
    assert.deepEqual(ids, ["delete-account", "sign-out"]);
  });
});

describe("web pages", () => {
  it("accepts a plain http(s) origin and drops a trailing slash", () => {
    assert.equal(parseWebOrigin(" https://www.example.com/ "), "https://www.example.com");
    assert.equal(parseWebOrigin("http://localhost:3000"), "http://localhost:3000");
    assert.equal(parseWebOrigin("http://192.168.1.20:3000/"), "http://192.168.1.20:3000");
    assert.equal(parseWebOrigin("http://[::1]:3000"), "http://[::1]:3000");
    // Normalized, not refused: an upper-case host and the scheme's default port.
    assert.equal(parseWebOrigin("https://Example.com:443/"), "https://example.com");
  });

  it("is null when unset or anything else", () => {
    for (const value of [
      undefined,
      null,
      "",
      "  ",
      "example.com",
      "javascript:alert(1)",
      "https://",
      "https://user:pass@example.com",
      "https://example.com/app",
      "https://example.com?x=1",
      "https://example.com#x",
      "https://exa mple.com",
      "https://example.com:70000",
      // `URL` normalizes these to a bare origin, so the raw value has to be checked.
      "https://example.com/app/..",
      "https://example.com?",
      "https://example.com#",
      "https://example.com/?",
      "https://example.com/#",
      "https://example.com//",
      "https://example.com\\app\\..",
      "https://@example.com",
      "https:example.com",
    ]) {
      assert.equal(parseWebOrigin(value), null, String(value));
    }
  });

  it("links to the pages with the trailing slash the site serves", () => {
    assert.equal(webPageUrl("https://example.com", "privacy"), "https://example.com/privacy/");
    assert.equal(webPageUrl("https://example.com", "terms"), "https://example.com/terms/");
  });
});

describe("feedbackMailto", () => {
  it("prefills the subject, two lines to write in, the page and the app version", () => {
    const link = feedbackMailto("hello@example.com", { page: "/profile", version: "0.1.0", os: "ios" });
    const [address, query] = link.split("?");
    assert.equal(address, "mailto:hello@example.com");
    assert.doesNotMatch(query, /\+/);
    const params = Object.fromEntries(query.split("&").map((pair) => pair.split("=").map(decodeURIComponent)));
    assert.deepEqual(params, {
      subject: "SwatchWatch beta feedback",
      body: "\r\n\r\nPage: /profile\r\nApp version: 0.1.0 (ios)",
    });
  });
});
