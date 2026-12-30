/**
 * Unit tests for lib/email/kinds (#1081): the text of the welcome email.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { EMAIL_KINDS, escapeHtml } = require("../dist/lib/email/kinds");

const UNSUBSCRIBE = "https://web.test/unsubscribe/?token=abc";
const context = (overrides = {}) => ({
  displayName: "Angela",
  webUrl: "https://web.test",
  unsubscribeUrl: UNSUBSCRIBE,
  subjectPrefix: "",
  ...overrides,
});
const build = (overrides) => EMAIL_KINDS.welcome.build(context(overrides));

const COPY = [
  "Thanks for trying SwatchWatch. It is most useful once it knows what you own, so start with a few bottles you have close by.",
  "Scan a bottle: photograph the front, then the sticker on the bottom.",
  "Have a spreadsheet? Import it in one go.",
  "After that, scan a bottle in the shop before you buy it, and SwatchWatch tells you if you already own it or have something close.",
  "This is an early beta. If something is wrong or confusing, reply to this email. It comes to me.",
  "Matt",
  "You get this because tips and news are on for your account.",
];

/** The words a reader sees in the HTML: the body without tags. */
const visibleText = (html) =>
  html
    .slice(html.indexOf("<body"))
    .split(/<[^>]*>/)
    .join(" ")
    .replace(/\s+/g, " ");

/** Every link in the HTML, as [label, address]. */
const htmlLinks = (html) =>
  [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, href, label]) => [label, href]);

/** Every "label: address" line in the text version, as [label, address]. */
const textLinks = (text) =>
  [...text.matchAll(/^([^:\n]+): (https:\/\/\S+)$/gm)].map(([, label, href]) => [label, href]);

describe("welcome email", () => {
  it("belongs to the welcome group", () => {
    assert.equal(EMAIL_KINDS.welcome.group, "welcome");
  });

  it("has the subject, with the environment's prefix, and never the name", () => {
    assert.equal(build().subject, "Welcome to SwatchWatch");
    assert.equal(build({ subjectPrefix: "[dev] " }).subject, "[dev] Welcome to SwatchWatch");
    assert.equal(build({ displayName: "Zebedee" }).subject, "Welcome to SwatchWatch");
  });

  it("uses the spec's copy, in order, in both versions", () => {
    const { html, text } = build();
    for (const body of [visibleText(html), text.replace(/\s+/g, " ")]) {
      let from = body.indexOf("Hi Angela,");
      assert.ok(from >= 0, body);
      for (const sentence of COPY) {
        const at = body.indexOf(sentence, from);
        assert.ok(at >= 0, `missing or out of order: ${sentence}`);
        from = at + sentence.length;
      }
    }
  });

  it("greets without a name when there is none", () => {
    for (const displayName of [null, "", "  \n\t "]) {
      const { html, text } = build({ displayName });
      assert.ok(text.startsWith("Hi,\n"), JSON.stringify(text.slice(0, 20)));
      assert.ok(html.includes(">Hi,</p>"));
    }
  });

  it("collapses whitespace and line breaks in the name", () => {
    const { html, text } = build({ displayName: "  Angela\r\n\r\nB.\u2028\tSmith " });
    assert.ok(text.startsWith("Hi Angela B. Smith,\n"));
    assert.ok(html.includes(">Hi Angela B. Smith,</p>"));
  });

  it("escapes the name in the HTML and leaves it as typed in the text", () => {
    const { html, text } = build({ displayName: "<b>Ann</b>" });
    assert.ok(html.includes("Hi &lt;b&gt;Ann&lt;/b&gt;,"));
    assert.ok(!html.includes("<b>Ann</b>"));
    assert.ok(text.startsWith("Hi <b>Ann</b>,\n"));
  });

  it("links Rapid Add, the import page and unsubscribe", () => {
    const { html, text } = build();
    const links = [
      ["Open Rapid Add", "https://web.test/rapid-add/"],
      ["Import your collection", "https://web.test/polishes/import/"],
      ["Unsubscribe", UNSUBSCRIBE],
    ];
    assert.deepEqual(htmlLinks(html), links);
    assert.deepEqual(textLinks(text), links);
  });

  it("does not double the slash when the web address ends in one", () => {
    const { html, text } = build({ webUrl: "https://web.test/" });
    for (const links of [htmlLinks(html), textLinks(text)]) {
      assert.deepEqual(links.slice(0, 2).map(([, href]) => href), [
        "https://web.test/rapid-add/",
        "https://web.test/polishes/import/",
      ]);
    }
  });

  it("escapes addresses in HTML attributes only", () => {
    const unsubscribeUrl = 'https://web.test/unsubscribe/?token=a&x="<';
    const { html, text } = build({ unsubscribeUrl });
    assert.ok(html.includes('href="https://web.test/unsubscribe/?token=a&amp;x=&quot;&lt;"'));
    assert.ok(text.includes(`Unsubscribe: ${unsubscribeUrl}`));
  });

  it("leaves out only the unsubscribe link when there is no address", () => {
    const { html, text } = build({ unsubscribeUrl: null });
    for (const body of [html, text]) {
      assert.ok(body.includes("You get this because tips and news are on for your account."));
      assert.ok(!body.includes("Unsubscribe"));
    }
  });

  it("is a single column with inline styles, a language and no images or colors", () => {
    const { html } = build();
    assert.ok(html.startsWith("<!DOCTYPE html>"));
    assert.ok(html.includes('<html lang="en">'));
    assert.ok(!/<img|<style|<link|<table|class=|url\(/i.test(html));
    // No colors of its own, so light and dark mail apps each use theirs.
    const styles = [...html.matchAll(/style="([^"]*)"/g)].map((match) => match[1]);
    assert.ok(styles.length > 0);
    for (const style of styles) assert.ok(!/color\s*:|background/i.test(style), style);
  });

  it("builds the same output twice from the same input", () => {
    assert.deepEqual(build(), build());
  });
});

describe("escapeHtml", () => {
  it("escapes the five special characters, once", () => {
    assert.equal(escapeHtml(`&<>"' &amp;`), "&amp;&lt;&gt;&quot;&#39; &amp;amp;");
  });
});

describe("invitation email", () => {
  const { html, text, subject } = EMAIL_KINDS.invitation.build(
    context({ displayName: null, unsubscribeUrl: null, subjectPrefix: "[dev] ", webUrl: "https://web.test/" })
  );

  it("needs no choice, and links only to the join page", () => {
    assert.equal(EMAIL_KINDS.invitation.group, "invitation");
    assert.equal(subject, "[dev] You're invited to SwatchWatch");
    assert.deepEqual(htmlLinks(html), [["Accept your invitation", "https://web.test/join/"]]);
    assert.deepEqual(textLinks(text), [["Accept your invitation", "https://web.test/join/"]]);
  });
});
