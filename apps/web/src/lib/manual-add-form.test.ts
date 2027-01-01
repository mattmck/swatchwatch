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

it("says what is wrong with a price", () => {
  const error = (purchasePrice: string) => check({ purchasePrice }).purchasePrice;
  assert.equal(error("12.345"), "Use at most 2 decimal places. For thousands, type 1500.");
  assert.equal(error("cheap"), "Enter a price such as 12.50.");
  assert.equal(error("-3"), "A price can't be negative.");
  assert.equal(error("1,500"), undefined);
});

it("a price can be typed with a point or a comma", () => {
  assert.deepEqual(["", " ", "12.5", "12,50", ".5", "12.", "0", "$12"].map(parsePrice), [null, null, 12.5, 12.5, 0.5, 12, 0, 12]);
  // Thousands, as in yen or won: 1,500 is not 1.5 (#1088).
  assert.deepEqual(["1,500", "1,234.56", "1.234,56"].map(parsePrice), [1500, 1234.56, 1234.56]);
  for (const text of ["abc", "12.345", "1.2.3", "1e5", "12.3456", "-", "-3"]) assert.ok(Number.isNaN(parsePrice(text)), text);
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

  it("says so when typed details gave way to the catalog's", () => {
    assert.match(savedMessage(polish, { as: "catalog", alreadyHeld: false }, { typedByHand: true }).text, /not the ones you typed/);
  });

  it("says when nothing was added, on every list", () => {
    const three = savedMessage({ ...polish, quantity: 3 }, { as: "catalog", alreadyHeld: true }, { typedByHand: true, asked: "owned" });
    assert.deepEqual(three, {
      title: "You had this polish already",
      text: "OPI Big Apple Red is in your collection. No bottle was added: you have 3 bottles of it. If one is missing, open the polish to add it.",
    });
    const picked = savedMessage(polish, { as: "catalog", alreadyHeld: true }, { typedByHand: false });
    assert.match(picked.text, /No bottle was added\. Your details were saved to it\./);
    const wished = savedMessage({ ...polish, status: "wishlist", quantity: 1 }, { as: "catalog", alreadyHeld: true }, { typedByHand: true, asked: "wishlist" });
    assert.equal(wished.title, "Already on your wishlist");
    assert.match(wished.text, /nothing was added twice/);
    assert.doesNotMatch(wished.text, /bottle/, "a wishlist row holds none");
  });

  it("says how many bottles there are now, by name and by the suggestion's own button", () => {
    const byName = savedMessage({ ...polish, quantity: 4 }, { as: "catalog", alreadyHeld: true, anotherBottle: true }, { typedByHand: true, asked: "owned" });
    assert.equal(byName.title, "You now have 4 bottles");
    assert.match(byName.text, /What you had written on it was kept/);
    const byButton = savedMessage({ ...polish, quantity: 4 }, { as: "catalog", alreadyHeld: true }, { typedByHand: false, asked: "owned", addedBottle: true });
    assert.equal(byButton.title, "You now have 4 bottles");
  });

  it("says from where a polish moved, instead of that nothing was added (#1041)", () => {
    const moved = (movedFrom: "wishlist" | "archived" | "destash", quantity: number) =>
      savedMessage({ ...polish, quantity }, { as: "catalog", alreadyHeld: true, movedFrom }, { typedByHand: true, asked: "owned" });
    assert.deepEqual(moved("wishlist", 1), {
      title: "Moved from your wishlist",
      text: "OPI Big Apple Red is in your collection. You have 1 bottle of it.",
    });
    assert.equal(moved("archived", 1).title, "Moved from your archive");
    assert.equal(moved("destash", 2).text, "OPI Big Apple Red is in your collection. You have 2 bottles of it.");
    const away = savedMessage({ ...polish, status: "wishlist", quantity: 3 }, { as: "catalog", alreadyHeld: true, movedFrom: "archived" }, { typedByHand: true });
    assert.deepEqual(away, { title: "Moved from your archive", text: "OPI Big Apple Red is on your wishlist." });
  });

  it("says that an owned polish stayed where it is when another list was asked", () => {
    for (const [asked, list] of [["wishlist", "wishlist"], ["destash", "destash list"], ["archived", "archive"]] as const) {
      const stayed = savedMessage({ ...polish, quantity: 3 }, { as: "catalog", alreadyHeld: true }, { typedByHand: true, asked });
      assert.equal(stayed.title, "Already in your collection");
      assert.match(stayed.text, new RegExp(`with 3 bottles: it was not moved to your ${list}, and no bottle was added`));
      assert.doesNotMatch(stayed.text, /now have/);
    }
    // Picked from the suggestions it does move.
    const moved = savedMessage({ ...polish, status: "destash", quantity: 3 }, { as: "catalog", alreadyHeld: true, movedFrom: "owned" }, { typedByHand: false, asked: "destash" });
    assert.deepEqual(moved, { title: "Moved from your collection", text: "OPI Big Apple Red is on your destash list. You have 3 bottles of it." });
  });
});
