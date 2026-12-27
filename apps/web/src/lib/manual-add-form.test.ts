import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  firstInvalidField,
  parsePrice,
  savedMessage,
  savedOf,
  serverFieldError,
  validateManualAdd,
  type ManualAddFields,
} from "./manual-add-form";

const filled: ManualAddFields = {
  brand: "OPI", name: "Big Apple Red", color: "Red", colorHex: "", collection: "", quantity: "1", size: "",
  purchasePrice: "", purchaseCurrency: "", notes: "", tags: "",
};
const check = (over: Partial<ManualAddFields>, catalogPolish = false, minQuantity = 1) =>
  validateManualAdd({ ...filled, ...over }, { catalogPolish, minQuantity });

describe("validateManualAdd", () => {
  it("asks for brand, name and color only", () => {
    assert.deepEqual(check({}), {});
    const errors = check({ brand: " ", name: "", color: "" });
    assert.deepEqual(Object.keys(errors), ["brand", "name", "color"]);
    assert.equal(firstInvalidField(errors), "brand");
    assert.equal(firstInvalidField({}), null);
  });

  it("asks for none of them when the polish is the catalog's, and still checks the user's own fields", () => {
    assert.deepEqual(Object.keys(check({ brand: "", name: "", color: "", colorHex: "x", purchasePrice: "abc" }, true)), ["purchasePrice"]);
  });

  it("counts bottles in whole numbers, none only on an edit, and takes an empty box for the smallest", () => {
    for (const quantity of ["", "0", "3"]) assert.deepEqual(check({ quantity }, false, 0), {}, quantity);
    for (const quantity of ["-1", "0.5"]) assert.match(check({ quantity }, false, 0).quantity ?? "", /from 0 to 9,999/, quantity);
    assert.deepEqual(check({ quantity: "" }), {});
    assert.match(check({ quantity: "0" }).quantity ?? "", /from 1 to 9,999/);
  });

  it("finds what the API would refuse", () => {
    const long = "x".repeat(201);
    const cases: [Partial<ManualAddFields>, keyof ManualAddFields][] = [
      [{ brand: long }, "brand"],
      [{ name: long }, "name"],
      [{ color: long }, "color"],
      [{ collection: long }, "collection"],
      [{ size: long }, "size"],
      [{ colorHex: "reddish" }, "colorHex"],
      ...["10000", "0", "-1", "1.5"].map((quantity): [Partial<ManualAddFields>, keyof ManualAddFields] => [{ quantity }, "quantity"]),
      [{ purchasePrice: "-3" }, "purchasePrice"],
      [{ purchasePrice: "12 dollars" }, "purchasePrice"],
      [{ purchasePrice: "100000000" }, "purchasePrice"],
      [{ purchaseCurrency: "US" }, "purchaseCurrency"],
      [{ notes: "x".repeat(10_001) }, "notes"],
      [{ tags: "x".repeat(101) }, "tags"],
      [{ tags: Array.from({ length: 101 }, (_, i) => `t${i}`).join(",") }, "tags"],
    ];
    for (const [over, field] of cases) assert.deepEqual(Object.keys(check(over)), [field], JSON.stringify(over).slice(0, 60));
    assert.deepEqual(check({ colorHex: "#c2185b", purchasePrice: "12,50", purchaseCurrency: "usd", quantity: "9999" }), {});
  });
});

it("a price can be typed with a point or a comma", () => {
  assert.deepEqual(["", " ", "12.5", "12,50", ".5", "12.", "0", "12.345"].map(parsePrice), [null, null, 12.5, 12.5, 0.5, 12, 0, 12.35]);
  for (const text of ["abc", "1.2.3", "1e5", "$12", "-"]) assert.ok(Number.isNaN(parsePrice(text)), text);
});

describe("serverFieldError", () => {
  it("puts the API's message on its field, in the form's words", () => {
    // Messages as `packages/functions/src/lib/polish-request.ts` and `inventory.ts` write them.
    const refused = (message: string) => serverFieldError({ status: 400, message });
    assert.deepEqual(refused("purchasePrice must have at most 2 decimal places"), {
      purchasePrice: "The purchase price must have at most 2 decimal places.",
    });
    assert.deepEqual(refused("vendorHex must be a 6-digit hex color such as #E0457B"), {
      colorHex: "The color code must be a 6-digit hex color such as #E0457B.",
    });
    assert.deepEqual(refused("brand contains a character that cannot be saved"), { brand: "The brand contains a character that cannot be saved." });
    assert.deepEqual(refused("quantity must be a whole number from 0 to 9999"), { quantity: "The quantity must be a whole number from 0 to 9999." });
  });

  it("leaves everything else to the message above the buttons", () => {
    assert.equal(serverFieldError({ status: 400, message: "barcode must be a valid EAN/UPC barcode" }), null);
    assert.equal(serverFieldError({ status: 500, message: "name lookup failed" }), null);
    assert.equal(serverFieldError(new Error("Failed to fetch")), null);
  });

  it("a taken name is the name's error", () => {
    assert.deepEqual(Object.keys(serverFieldError({ status: 409, message: "x", body: { code: "shade_identity_taken" } }) ?? {}), ["name"]);
  });
});

it("an answer from before `saved` still says whose the polish is", () => {
  const polish = { id: "9", brand: "OPI", name: "Red" } as Parameters<typeof savedOf>[0];
  assert.deepEqual(savedOf(polish), { as: "catalog", alreadyHeld: false });
  assert.deepEqual(savedOf({ ...polish, ownSubmitted: true }), { as: "private", alreadyHeld: false });
  assert.deepEqual(savedOf({ ...polish, saved: { as: "catalog", alreadyHeld: true } }), { as: "catalog", alreadyHeld: true });
});

describe("savedMessage", () => {
  const polish = { brand: "OPI", name: "Big Apple Red", status: "owned" as const };
  it("says catalog or private, and never both", () => {
    const own = savedMessage(polish, { as: "private", alreadyHeld: false }, { typedByHand: true });
    assert.equal(own.title, "Saved as your own polish");
    assert.match(own.text, /^OPI Big Apple Red is in your collection\. .*only you can see it/);
    const catalog = savedMessage({ ...polish, status: "wishlist" }, { as: "catalog", alreadyHeld: false }, { typedByHand: false });
    assert.equal(catalog.title, "Added from the catalog");
    assert.match(catalog.text, /is on your wishlist/);
    assert.doesNotMatch(catalog.text, /private|you typed/);
  });

  it("says so when typed details gave way to the catalog's, and when nothing was added", () => {
    assert.match(savedMessage(polish, { as: "catalog", alreadyHeld: false }, { typedByHand: true }).text, /not the ones you typed/);
    const held = savedMessage(polish, { as: "catalog", alreadyHeld: true }, { typedByHand: false });
    assert.equal(held.title, "You had this polish already");
    assert.match(held.text, /nothing was added twice/);
    const three = savedMessage({ ...polish, quantity: 3 }, { as: "catalog", alreadyHeld: true }, { typedByHand: true });
    assert.match(three.text, /You have 3 bottles of it\./);
    const more = savedMessage({ ...polish, quantity: 4 }, { as: "catalog", alreadyHeld: true, anotherBottle: true }, { typedByHand: true, asked: "owned" });
    assert.match(more.text, /You now have 4 bottles of it\./);
  });

  it("says that an owned polish stayed where it is when another list was asked", () => {
    for (const [asked, list] of [["wishlist", "wishlist"], ["destash", "destash list"]] as const) {
      const stayed = savedMessage({ ...polish, quantity: 3 }, { as: "catalog", alreadyHeld: true }, { typedByHand: true, asked });
      assert.equal(stayed.title, "Already in your collection");
      assert.match(stayed.text, new RegExp(`with 3 bottles: it was not moved to your ${list}, and no bottle was added`));
      assert.doesNotMatch(stayed.text, /now have/);
    }
    // Picked from the suggestions it does move.
    const moved = savedMessage({ ...polish, status: "destash", quantity: 3 }, { as: "catalog", alreadyHeld: true }, { typedByHand: false, asked: "destash" });
    assert.match(moved.text, /is on your destash list/);
  });
});
