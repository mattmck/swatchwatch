import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isShopList, shownCollection } from "./shop-handles";
import { resolvePolishFinishes, resolveShownFinishes, resolveShownOwnFinishes } from "../types/polish";

const shown = (collection: string | null | undefined) => shownCollection({ collection });

describe("shownCollection", () => {
  it("hides a shop's own lists, however they are written", () => {
    for (const name of [
      "all-products", "All Products", " all_products ", "all", "everything", "shop-all", "new", "What's New", "What’s new", "sale",
      "best-seller", "Best Sellers", "retirement", "soon-retiring", "dearly-departed", "nail-tool",
    ]) {
      assert.equal(shown(name), null, name);
      assert.equal(isShopList(name), true, name);
    }
  });

  it("hides a finish used as a collection", () => {
    for (const name of ["chrome", "glitter", "holographic", "crushed-holographic", "metallic", "magnetic", "iridescent", "Flakies", "Toppers", "cremes"]) {
      assert.equal(shown(name), null, name);
      assert.equal(isShopList(name), false, name);
    }
  });

  it("keeps real collections, also when a list or a finish is part of the name", () => {
    for (const name of [
      "danse-macabre", "avatar", "a-tale-of-5-lacquers-set", "one-coat-chrome", "Ultra Chromes", "Holo Taco Cremes", "Holo Taco Toppers",
      "Iconic Shades", "Essie Originals", "ILNP Originals", "Soft Shades", "New York", "Everything Nice", "Best of 2026", "birthstone", "Spring 2026",
    ]) {
      assert.equal(shown(name), name, name);
    }
  });

  it("has nothing to show for an empty one", () => {
    for (const none of [undefined, null, "", "  "]) assert.equal(shown(none), null);
  });

  it("leaves what a user typed on their own polish", () => {
    assert.equal(shownCollection({ collection: "Sale", ownSubmitted: true }), "Sale");
  });
});

describe("finishes and shop lists", () => {
  it("never shows a shop's list as a finish, and falls back to what the photo says", () => {
    const polish = { finish: "all-products", finishes: [] };
    assert.deepEqual(resolveShownFinishes(polish), { finishes: [], guessed: false });
    assert.deepEqual(resolveShownFinishes({ ...polish, detectedFinishes: ["creme"] }), { finishes: ["creme"], guessed: true });
    assert.deepEqual(resolveShownOwnFinishes(polish), []);
  });

  it("shows the finishes, not the old single one, and keeps the stored value for forms", () => {
    const polish = { finish: "all-products", finishes: ["thermal", "shimmer"] };
    assert.deepEqual(resolveShownFinishes(polish).finishes, ["thermal", "shimmer"]);
    assert.deepEqual(resolvePolishFinishes({ finish: "all-products", finishes: [] }), ["all-products"]);
    // An older payload with only the single finish still shows it.
    assert.deepEqual(resolveShownFinishes({ finish: "chrome" }).finishes, ["chrome"]);
  });
});
