import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { lookSharePath, wishlistSharePath } from "swatchwatch-shared";
import { buildShareUrl, canUseShareSheet, shareOrCopy } from "./share-url";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";
const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
const setNavigator = (value: unknown) => Object.defineProperty(globalThis, "navigator", { value, configurable: true });

afterEach(() => {
  if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  else Reflect.deleteProperty(globalThis, "navigator");
});

describe("buildShareUrl", () => {
  it("builds absolute static-export URLs with the token in the query", () => {
    assert.equal(buildShareUrl("https://swatchwatch.app", wishlistSharePath(TOKEN)), `https://swatchwatch.app/w/?token=${TOKEN}`);
    assert.equal(buildShareUrl("https://swatchwatch.app", lookSharePath(TOKEN)), `https://swatchwatch.app/l/?token=${TOKEN}`);
  });
});

describe("shareOrCopy", () => {
  const refuse = (name: string) => async () => {
    throw Object.assign(new Error(name), { name });
  };
  const clipboard = (copied: string[]) => ({ writeText: async (text: string) => void copied.push(text) });

  it("opens the share sheet where there is one", async () => {
    const sent: unknown[] = [];
    setNavigator({ share: async (data: unknown) => void sent.push(data) });
    assert.equal(canUseShareSheet(), true);
    assert.equal(await shareOrCopy("Sam's wishlist", "https://x/w"), "shared");
    assert.deepEqual(sent, [{ title: "Sam's wishlist", url: "https://x/w" }]);
    setNavigator({});
    assert.equal(canUseShareSheet(), false);
  });

  it("copies when the sheet is refused, but not when it is closed", async () => {
    const copied: string[] = [];
    setNavigator({ share: refuse("AbortError"), clipboard: clipboard(copied) });
    assert.equal(await shareOrCopy("t", "u"), "closed");
    assert.deepEqual(copied, []);
    setNavigator({ share: refuse("NotAllowedError"), clipboard: clipboard(copied) });
    assert.equal(await shareOrCopy("t", "u"), "copied");
    assert.deepEqual(copied, ["u"]);
    setNavigator({ share: refuse("NotAllowedError") });
    assert.equal(await shareOrCopy("t", "u"), "failed");
  });
});
