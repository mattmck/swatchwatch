import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Polish } from "swatchwatch-shared";
import {
  applyEditPatch,
  buildEditPatch,
  changedMeanwhileMessage,
  currencyOptions,
  defaultCurrency,
  draftFor,
  formatPurchaseLine,
  initialEditForm,
  isCurrencyChosen,
  type PolishEditForm,
  isShadeIdentityTaken,
  isValidPurchaseDate,
  nextEditRating,
  priceToInput,
  startsWithOneBottle,
  validateEditForm,
} from "./polish-edit";

const polish = (extra: Partial<Polish> = {}): Polish =>
  ({ id: "7", brand: "Holo Taco", name: "Scattered", color: "Pink", status: "owned", quantity: 1, createdAt: "", updatedAt: "", ...extra }) as Polish;

describe("dates", () => {
  it("validates real calendar dates", () => {
    assert.equal(isValidPurchaseDate("2026-03-04"), true);
    assert.equal(isValidPurchaseDate("2026-02-30"), false);
    assert.equal(isValidPurchaseDate("2026-3-4"), false);
    assert.equal(isValidPurchaseDate("2026-03-05", "2026-03-04"), false);
    assert.equal(isValidPurchaseDate("2026-03-04", "2026-03-04"), true);
  });
});

describe("currency", () => {
  it("prefers existing, then last used, then locale, then USD", () => {
    assert.equal(defaultCurrency({ existing: "eur", lastUsed: "GBP", locale: "en-US" }), "EUR");
    assert.equal(defaultCurrency({ lastUsed: "GBP", locale: "en-US" }), "GBP");
    assert.equal(defaultCurrency({ locale: "en-GB" }), "GBP");
    assert.equal(defaultCurrency({ locale: "de_DE" }), "EUR");
    assert.equal(defaultCurrency({ locale: "xx" }), "USD");
    assert.equal(defaultCurrency({ existing: "EU" }), "USD");
  });
  it("adds an unlisted saved currency first", () => {
    assert.equal(currencyOptions("TRY")[0], "TRY");
    assert.equal(currencyOptions("USD")[0], "USD");
    assert.equal(currencyOptions("USD").length, currencyOptions().length);
  });
});

describe("edit form", () => {
  it("seeds from the polish", () => {
    const form = initialEditForm(
      polish({ rating: 4, notes: "nice", quantity: 2, purchasePrice: 12, purchaseCurrency: "USD", purchaseDate: "2026-03-04T00:00:00Z" }),
      "USD",
    );
    assert.deepEqual(form, {
      rating: 4, notes: "nice", status: "owned", quantity: 2, price: "12.00", currency: "USD", currencyTapped: false, purchaseDate: "2026-03-04",
      brand: "Holo Taco", name: "Scattered", colorName: "Pink", hex: "", finishes: [],
    });
    assert.equal(priceToInput(null), "");
  });

  it("clears a star by tapping it again", () => {
    assert.equal(nextEditRating(3, 3), 0);
    assert.equal(nextEditRating(3, 5), 5);
  });

  it("validates", () => {
    const base = polish();
    const ok = initialEditForm(base, "USD");
    assert.deepEqual(validateEditForm(ok, base, "2026-10-23"), {});
    assert.equal(validateEditForm({ ...ok, price: "x" }, base, "2026-10-23").price, "Enter a price such as 12.50.");
    assert.equal(validateEditForm({ ...ok, price: "12.345" }, base, "2026-10-23").price, "Use at most 2 decimal places. For thousands, type 1500.");
    assert.ok(validateEditForm({ ...ok, purchaseDate: "2027-01-01" }, base, "2026-10-23").purchaseDate);
    assert.ok(validateEditForm({ ...ok, quantity: 0 }, base, "2026-10-23").quantity);
    // A saved rating and purchase date can be cleared.
    const saved = polish({ rating: 3, purchaseDate: "2026-01-01" });
    const cleared = { ...initialEditForm(saved, "USD"), rating: 0, purchaseDate: "" };
    assert.deepEqual(validateEditForm(cleared, saved, "2026-10-23"), {});
  });

  it("validates the catalog fields only for the caller's own private shade", () => {
    const shared = polish({ vendorHex: "#112233" });
    const blank = { ...initialEditForm(shared, "USD"), brand: "", name: "", hex: "zzz" };
    assert.deepEqual(validateEditForm(blank, shared, "2026-10-23"), {});
    const own = polish({ ownSubmitted: true, vendorHex: "#112233" });
    const errors = validateEditForm(blank, own, "2026-10-23");
    assert.ok(errors.brand && errors.name && errors.hex);
    assert.ok(validateEditForm({ ...initialEditForm(own, "USD"), hex: "" }, own, "2026-10-23").hex);
    assert.deepEqual(validateEditForm(initialEditForm(own, "USD"), own, "2026-10-23"), {});
  });

  it("ignores quantity for wishlist rows", () => {
    const wish = polish({ status: "wishlist", quantity: 0 });
    const form = initialEditForm(wish, "USD");
    assert.deepEqual(validateEditForm({ ...form, quantity: 0 }, wish, "2026-10-23"), {});
    assert.equal(buildEditPatch({ ...form, notes: "x" }, wish)?.quantity, undefined);
  });

  it("a polish that comes back starts at one bottle, whatever count it kept, and says that the number was on screen", () => {
    for (const status of ["wishlist", "archived"] as const) {
      const kept = polish({ status, quantity: 3 });
      const form = { ...initialEditForm(kept, "USD"), status: "owned" as const };
      assert.equal(startsWithOneBottle(kept.status, form.status), true);
      const { status: to, quantity, quantityTyped } = buildEditPatch(form, kept)!;
      assert.deepEqual([to, quantity, quantityTyped], ["owned", 1, true]);
      assert.equal(buildEditPatch({ ...form, quantity: 3 }, kept)?.quantity, 3, "typed, it is meant");
    }
    const destash = polish({ status: "destash", quantity: 3 });
    const kept = { ...initialEditForm(destash, "USD"), status: "owned" as const };
    assert.deepEqual([startsWithOneBottle(destash.status, kept.status), buildEditPatch(kept, destash)?.quantity], [false, 3]);
  });

  it("goes on from what the polish is now, and never offers a move its buttons do not", () => {
    const owned = polish();
    const archived = polish({ status: "archived", quantity: 3 });
    const typed = { ...initialEditForm(owned, "USD"), notes: "x", quantity: 4 };
    for (const status of ["owned", "destash"] as const) {
      const before = polish({ status, quantity: 2 });
      const now = polish({ status, quantity: 5 });
      const draft = draftFor({ ...initialEditForm(before, "USD"), quantity: 3, notes: "x" }, before, now);
      assert.deepEqual([draft.quantity, draft.notes, buildEditPatch(draft, now)?.quantity], [5, "x", undefined], status);
    }
    assert.equal(changedMeanwhileMessage(polish({ status: "destash", quantity: 5 })).startsWith("You have 5 bottles in Destash now:"), true);
    assert.deepEqual(draftFor(typed, owned, archived), { ...typed, status: "archived" });
    const noted = draftFor(typed, owned, polish({ rating: 5, purchasePrice: 9, purchaseCurrency: "EUR" }));
    assert.deepEqual([noted.notes, noted.rating, noted.price, noted.currency], ["x", 5, "9.00", "EUR"], "what was left alone is as it is now");
    // A tapped currency stays the user's, whatever was saved or cleared elsewhere (#1132); one left alone does not.
    const gbp = polish({ purchasePrice: 5, purchaseCurrency: "GBP" });
    const chose = (form: PolishEditForm, before: Polish, now: Polish) => {
      const draft = draftFor(form, before, now);
      return [draft.currency, isCurrencyChosen(draft, now)];
    };
    const tapped = (before: Polish, currency: string) => ({ ...initialEditForm(before, currency), currency, currencyTapped: true });
    assert.deepEqual(chose(tapped(gbp, "EUR"), gbp, owned), ["EUR", true], "tapped, then the saved one was cleared");
    assert.deepEqual(chose(tapped(owned, "EUR"), owned, gbp), ["EUR", true], "tapped, then another one was saved");
    assert.deepEqual(chose(initialEditForm(gbp, "GBP"), gbp, owned), ["GBP", false], "only saved, then cleared");
    assert.deepEqual(chose(initialEditForm(owned, "USD"), owned, gbp), ["GBP", true], "only offered, then one was saved");
    const rebuy = { ...initialEditForm(archived, "USD"), status: "wishlist" as const };
    const bought = draftFor(rebuy, archived, polish({ quantity: 2 }));
    assert.deepEqual([bought.status, bought.quantity], ["owned", 2], "bought meanwhile: not to the wishlist, and with its bottles");
    const back = { ...rebuy, status: "owned" as const };
    const destash = draftFor(back, archived, polish({ status: "destash", quantity: 2 }));
    assert.deepEqual([destash.status, destash.quantity], ["owned", 2], "still what the user chose, with the bottles there are");
  });
});

describe("buildEditPatch", () => {
  it("is null when nothing changed", () => {
    const p = polish({ rating: 4, notes: "n", purchasePrice: 9.5, purchaseCurrency: "USD", purchaseDate: "2026-01-02" });
    assert.equal(buildEditPatch(initialEditForm(p, "USD"), p), null);
  });

  it("sends only changed fields, with the identity fields", () => {
    const p = polish();
    const form = { ...initialEditForm(p, "USD"), rating: 5, quantity: 3, price: "12,50", purchaseDate: "2026-03-04", notes: "  lovely " };
    assert.deepEqual(buildEditPatch(form, p), {
      brand: "Holo Taco",
      name: "Scattered",
      color: "Pink",
      rating: 5,
      notes: "lovely",
      quantity: 3,
      purchasePrice: 12.5,
      purchaseCurrency: "USD",
      purchaseDate: "2026-03-04",
    });
  });

  it("never says where the polish lives: that is the sheet of its own (#1117)", () => {
    const placed = polish({ storagePlace: { id: "31", name: "Bin 3" } });
    const patch = buildEditPatch({ ...initialEditForm(placed, "USD"), rating: 5 }, placed);
    assert.equal(patch?.rating, 5);
    assert.ok(!("storagePlaceId" in patch!) && !("storagePlace" in patch!));
  });

  it("sends no copy of a field nobody touched, whatever the form made of it to show it", () => {
    const identity = { brand: "Holo Taco", name: "Scattered", color: "Pink" };
    for (const [stored, shown] of [
      [{ quantity: 150 }, 150],
      [{ quantity: 9999 }, 9999],
      [{ quantity: 0 }, 1],
    ] as const) {
      const p = polish(stored);
      const form = initialEditForm(p, "USD");
      assert.equal(form.quantity, shown);
      assert.equal(buildEditPatch(form, p), null, `${stored.quantity} bottles, nothing changed`);
      assert.deepEqual(buildEditPatch({ ...form, rating: 4 }, p), { ...identity, rating: 4 });
    }
    // A price without a currency is shown with one the user may never have looked at.
    const p = polish({ purchasePrice: 10 });
    const opened = initialEditForm(p, "USD");
    assert.deepEqual(buildEditPatch({ ...opened, rating: 4 }, p, opened), { ...identity, rating: 4 });
    assert.deepEqual(buildEditPatch({ ...opened, currency: "EUR" }, p, opened), { ...identity, purchasePrice: 10, purchaseCurrency: "EUR" });
  });

  it("a long note, as the web takes it, can be edited", () => {
    const p = polish({ notes: "x".repeat(5000) });
    const form = { ...initialEditForm(p, "USD"), notes: `${"x".repeat(5000)}!` };
    assert.deepEqual(validateEditForm(form, p, "2026-10-23"), {});
    assert.equal(buildEditPatch(form, p)?.notes?.length, 5001);
    assert.equal(validateEditForm({ ...form, notes: "x".repeat(10_001) }, p, "2026-10-23").notes, "Notes are limited to 10,000 characters.");
  });

  it("sends the currency with the price when only the currency changed", () => {
    const p = polish({ purchasePrice: 10, purchaseCurrency: "USD" });
    const patch = buildEditPatch({ ...initialEditForm(p, "USD"), currency: "EUR" }, p);
    assert.equal(patch?.purchasePrice, 10);
    assert.equal(patch?.purchaseCurrency, "EUR");
  });

  it("clears price and currency together, and notes with an empty string", () => {
    const p = polish({ notes: "old", purchasePrice: 10, purchaseCurrency: "USD" });
    const patch = buildEditPatch({ ...initialEditForm(p, "USD"), price: "", notes: "" }, p);
    assert.equal(patch?.purchasePrice, null);
    assert.equal(patch?.purchaseCurrency, null);
    assert.equal(patch?.notes, "");
  });

  it("clears a saved rating and purchase date with null, and keeps them when untouched", () => {
    const p = polish({ rating: 3, purchaseDate: "2026-01-01T00:00:00Z" });
    const base = initialEditForm(p, "USD");
    assert.equal(buildEditPatch(base, p), null);
    const patch = buildEditPatch({ ...base, rating: 0, purchaseDate: "" }, p);
    assert.equal(patch?.rating, null);
    assert.equal(patch?.purchaseDate, null);
    assert.ok("rating" in (patch ?? {}) && "purchaseDate" in (patch ?? {}));
    // Nothing saved, nothing to clear: the keys are omitted (undefined means unchanged).
    const none = polish();
    const notes = buildEditPatch({ ...initialEditForm(none, "USD"), notes: "x" }, none);
    assert.ok(notes && !("rating" in notes) && !("purchaseDate" in notes));
    const next = applyEditPatch(p, patch!);
    assert.equal(next.rating, undefined);
    assert.equal(next.purchaseDate, undefined);
  });

  it("never sends catalog fields for a shared shade", () => {
    const p = polish({ vendorHex: "#112233", finishes: ["creme"] });
    const form = { ...initialEditForm(p, "USD"), brand: "Other", name: "Renamed", hex: "#FF0000", finishes: ["shimmer" as const], notes: "n" };
    assert.deepEqual(buildEditPatch(form, p), { brand: "Holo Taco", name: "Scattered", color: "Pink", notes: "n" });
  });

  it("sends corrected brand, name, finishes and color for the caller's own private shade", () => {
    const p = polish({ ownSubmitted: true, vendorHex: "#112233", finishes: ["creme"], finish: "creme" });
    const base = initialEditForm(p, "USD");
    assert.deepEqual(base.finishes, ["creme"]);
    assert.equal(base.hex, "#112233");
    assert.equal(buildEditPatch(base, p), null);
    const patch = buildEditPatch(
      { ...base, brand: " Indie Co ", name: "Midnight", colorName: "Navy", hex: "#0a1b3c", finishes: ["shimmer", "holographic"] },
      p,
    );
    assert.deepEqual(patch, {
      brand: "Indie Co",
      name: "Midnight",
      color: "Navy",
      vendorHex: "#0A1B3C",
      finish: "shimmer",
      finishes: ["shimmer", "holographic"],
    });
    const next = applyEditPatch(p, patch!);
    assert.equal(next.brand, "Indie Co");
    assert.deepEqual(next.finishes, ["shimmer", "holographic"]);
    assert.equal(next.vendorHex, "#0A1B3C");
  });

  it("keeps the existing color name when only finishes change on an own shade", () => {
    const p = polish({ ownSubmitted: true, vendorHex: "#112233", finishes: ["creme"] });
    const patch = buildEditPatch({ ...initialEditForm(p, "USD"), finishes: [] }, p);
    assert.deepEqual(patch, { brand: "Holo Taco", name: "Scattered", color: "Pink", finishes: [] });
  });

  it("applies the patch optimistically", () => {
    const p = polish({ notes: "old" });
    const patch = buildEditPatch({ ...initialEditForm(p, "USD"), notes: "new", rating: 2 }, p);
    assert.ok(patch);
    const next = applyEditPatch(p, patch);
    assert.equal(next.notes, "new");
    assert.equal(next.rating, 2);
    assert.equal(p.notes, "old");
  });
});

describe("isShadeIdentityTaken", () => {
  it("recognises the 409 shade_identity_taken body only", () => {
    const err = (status: number, body: unknown) => Object.assign(new Error("x"), { status, body });
    assert.equal(isShadeIdentityTaken(err(409, { code: "shade_identity_taken", existingShadeId: "3" })), true);
    assert.equal(isShadeIdentityTaken(err(409, { code: "other" })), false);
    assert.equal(isShadeIdentityTaken(err(400, { code: "shade_identity_taken" })), false);
    assert.equal(isShadeIdentityTaken(err(409, undefined)), false);
    assert.equal(isShadeIdentityTaken(null), false);
    assert.equal(isShadeIdentityTaken(new Error("boom")), false);
  });
});

describe("formatPurchaseLine", () => {
  it("formats price and date", () => {
    assert.equal(formatPurchaseLine({ purchasePrice: 12, purchaseCurrency: "USD", purchaseDate: "2026-03-04" }, "en-US"), "Paid $12.00 · 2026-03-04");
    assert.equal(formatPurchaseLine({ purchasePrice: 12 }, "en-US"), "Paid 12.00");
    assert.equal(formatPurchaseLine({ purchaseDate: "2026-03-04" }), "Bought 2026-03-04");
    assert.equal(formatPurchaseLine({}), null);
  });
});
