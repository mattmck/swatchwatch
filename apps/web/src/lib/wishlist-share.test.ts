import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  publicWishlistCount,
  publicWishlistTitle,
  readShareToken,
  sharedColorName,
  wishlistSharePrivacyNote,
} from "./wishlist-share";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE";

describe("readShareToken", () => {
  it("accepts a well-formed token", () => {
    assert.equal(readShareToken(new URLSearchParams({ token: TOKEN })), TOKEN);
  });

  it("rejects missing or malformed tokens", () => {
    assert.equal(readShareToken(new URLSearchParams()), null);
    assert.equal(readShareToken(null), null);
    assert.equal(readShareToken(new URLSearchParams({ token: "short" })), null);
    assert.equal(readShareToken(new URLSearchParams({ token: `${TOKEN}x` })), null);
    assert.equal(readShareToken(new URLSearchParams({ token: TOKEN.replace("A", "/") })), null);
  });
});

describe("public page copy", () => {
  it("uses the display name or a generic title", () => {
    assert.equal(publicWishlistTitle("Sam"), "Sam's wishlist");
    assert.equal(publicWishlistTitle(null), "A SwatchWatch wishlist");
    assert.equal(publicWishlistTitle("  "), "A SwatchWatch wishlist");
  });

  it("counts the polishes, and says when the list was cut", () => {
    assert.equal(publicWishlistCount(1, 1), "1 polish");
    assert.equal(publicWishlistCount(3, 3), "3 polishes");
    assert.equal(publicWishlistCount(500, 734), "Showing 500 of 734 polishes, by brand");
  });

  it("names colors in words", () => {
    assert.equal(sharedColorName("#F7D6E0"), "Pale pink");
    assert.equal(sharedColorName(null), "Color not known");
  });

  it("privacy note states what is and is not shared", () => {
    const note = wishlistSharePrivacyNote(1, 0);
    assert.match(note, /1 polish on your wishlist/);
    assert.match(note, /can't see your email, notes, prices, quantities/);
    assert.doesNotMatch(note, /hidden/);
    assert.match(wishlistSharePrivacyNote(3, 2), /2 polishes you added that aren't in the shared catalog yet stay hidden/);
  });
});
