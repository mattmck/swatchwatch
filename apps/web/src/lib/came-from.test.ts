import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { cameFromPolish } from "./came-from";

const at = (index: number, ...urls: (string | null)[]) => ({
  currentEntry: { index },
  entries: () => urls.map((url) => ({ url, sameDocument: true })),
});
const LIST = "https://x.test/polishes/?status=owned";
const PAGE = "https://x.test/polishes/detail/?id=7&returnTo=%2Fpolishes";
const FORM = "https://x.test/polishes/new/?id=7";

describe("cameFromPolish", () => {
  it("is true only when the entry right before is this polish's page", () => {
    assert.equal(cameFromPolish("7", at(2, LIST, PAGE, FORM)), true);
    assert.equal(cameFromPolish("7", at(1, PAGE.replace("detail/", "detail"), FORM)), true);
    assert.equal(cameFromPolish("8", at(2, LIST, PAGE, FORM)), false, "another polish");
    assert.equal(cameFromPolish("7", at(1, LIST, FORM, PAGE)), false, "ahead, not behind");
    assert.equal(cameFromPolish("7", at(0, FORM)), false, "opened by itself");
  });

  it("is false for a page of another document, which the browser may restore as it was (#1154)", () => {
    const entries = () => [
      { url: PAGE, sameDocument: false },
      { url: FORM, sameDocument: true },
    ];
    assert.equal(cameFromPolish("7", { currentEntry: { index: 1 }, entries }), false);
  });

  it("is false where the browser cannot say", () => {
    assert.equal(cameFromPolish("7", undefined), false);
    assert.equal(cameFromPolish("7", at(1, null, FORM)), false);
    assert.equal(cameFromPolish("7", { currentEntry: null, entries: () => [] }), false);
  });
});
