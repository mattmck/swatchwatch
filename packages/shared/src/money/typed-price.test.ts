import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseImportPrice } from "../import/polish-import";
import { isCurrencyCode } from "./currency-codes";
import { currencyForPrice, currencyNote, MAX_PURCHASE_PRICE, parsePriceInput } from "./typed-price";

const value = (text: string) => {
  const r = parsePriceInput(text);
  assert.ok(r.ok, `expected ${text} to parse`);
  return r.value;
};

describe("parsePriceInput", () => {
  it("reads one separator as people mean it: a comma before three digits groups, a point never does", () => {
    const DOT = "Use at most 2 decimal places. For thousands, type 1500.";
    for (const [text, expected] of [
      ["1,500", 1500],
      ["12,345", 12345],
      ["12.345", DOT],
      ["9.999", DOT],
      ["8.990", DOT],
      ["1.500", DOT],
      ["$1.500", DOT],
      ["0.125", DOT],
      ["1.234,56", 1234.56],
      ["1,234.56", 1234.56],
      ["1.000.000", 1000000],
      ["1,000,000", 1000000],
      ["12,5", 12.5],
      ["12,50", 12.5],
      ["0,99", 0.99],
      [" $12.00 ", 12],
      ["12.", 12],
      [".5", 0.5],
      ["12.3456", "Use at most 2 decimal places."],
      ["12,3456", "Use at most 2 decimal places."],
      ["0,500", "Use at most 2 decimal places."],
      ["1234,567", "Use at most 2 decimal places."],
      ["1,234.567", "Use at most 2 decimal places."],
    ] as const) {
      const parsed = parsePriceInput(text);
      assert.equal(parsed.ok ? parsed.value : parsed.error, expected, text);
    }
  });
  it("parses dot and comma decimals", () => {
    assert.equal(value("12.50"), 12.5);
    assert.equal(value("12,50"), 12.5);
    assert.equal(value("12,5"), 12.5);
    assert.equal(value("$ 12"), 12);
    assert.equal(value("€12,99"), 12.99);
  });
  it("handles thousands separators in either style", () => {
    assert.equal(value("1,234.56"), 1234.56);
    assert.equal(value("1.234,56"), 1234.56);
    assert.equal(value("1 234,56"), 1234.56);
    assert.equal(value("1,234"), 1234);
    assert.equal(value("1,234,567"), 1234567);
  });
  it("does not read a leading zero as a thousands group", () => {
    assert.equal(parsePriceInput("0.125").ok, false);
    assert.equal(value("0,50"), 0.5);
    assert.equal(parsePriceInput("0,500").ok, false);
    assert.equal(parsePriceInput("0,500,000").ok, false);
    assert.equal(value("1,234.50"), 1234.5);
    assert.equal(value("0.12"), 0.12);
  });
  it("takes what the API's column holds, and no more", () => {
    assert.equal(value(String(MAX_PURCHASE_PRICE)), MAX_PURCHASE_PRICE);
    assert.equal(parsePriceInput("100000000").ok, false);
  });
  it("treats empty as no price", () => {
    assert.equal(value(""), null);
    assert.equal(value("  "), null);
  });
  it("rejects bad input", () => {
    for (const bad of ["abc", "-5", "12.3456", "1.2.3", "12,34,56", ".", "1234567890123"]) {
      assert.equal(parsePriceInput(bad).ok, false, bad);
    }
  });
  it("accepts a bare decimal, and a point with nothing after it", () => {
    assert.equal(value(".5"), 0.5);
    assert.equal(value("12."), 12);
    assert.equal(value("0"), 0);
  });
});

/** What was typed, and the amount and currency both readers see; null = refused by both. */
const TYPED: readonly (readonly [string, readonly [number, string | null] | null])[] = [
  ["9", [9, null]],
  ["€9", [9, "EUR"]],
  ["€ 9,50", [9.5, "EUR"]],
  ["12,50 €", [12.5, "EUR"]],
  ["£8", [8, "GBP"]],
  ["¥1,500", [1500, "JPY"]],
  ["₩12,000", [12000, "KRW"]],
  ["₹250", [250, "INR"]],
  ["USD 1,234.50", [1234.5, "USD"]],
  ["9.99 cad", [9.99, "CAD"]],
  ["9EUR", [9, "EUR"]],
  ["$9 CAD", [9, "CAD"]],
  ["CAD $9", [9, "CAD"]],
  ["€9 EUR", [9, "EUR"]],
  // Many currencies use it, or this does not know it: the price is read, the currency is not guessed.
  ["$9", [9, null]],
  ["9.50 $", [9.5, null]],
  ["₽900", [900, null]],
  ["1 234,56 €", [1234.56, "EUR"]],
  ["1'234.50", [1234.5, null]],
  ["1.234,56", [1234.56, null]],
  ["12.345", null],
  ["€12.345", null],
  ["0,500", null],
  ["-3", null],
  ["-€3", null],
  ["€-3", null],
  ["€", null],
  ["$", null],
  ["EUR", null],
  ["USD 9 EUR", null],
  ["1$2", null],
  ["12€50", null],
  ["abc", null],
  ["free", null],
  ["1e3", null],
  ["100000000", null],
];

describe("a typed price in the forms and in the import (#1132)", () => {
  it("is the same amount and currency in both, or refused by both", () => {
    for (const [text, expected] of TYPED) {
      const form = parsePriceInput(text);
      const cell = parseImportPrice(text);
      assert.deepEqual(form.ok ? [form.value, form.currency] : null, expected, `form: ${text}`);
      assert.deepEqual(cell.error ? null : [cell.value, cell.currency ?? null], expected, `import: ${text}`);
    }
    for (const empty of ["", "  "]) {
      assert.deepEqual(parsePriceInput(empty), { ok: true, value: null, currency: null });
      assert.deepEqual(parseImportPrice(empty), {});
    }
  });

  it("differs in one thing: three letters that are no currency are refused by the forms only", () => {
    for (const [text, code] of [["9 pcs", "PCS"], ["SFr 9", "SFR"], ["9 new", "NEW"]] as const) {
      assert.equal(parsePriceInput(text).ok, false, text);
      assert.deepEqual(parseImportPrice(text), { value: 9, currency: code });
    }
  });

  it("knows the currencies people pay in, and no words", () => {
    for (const code of ["USD", "eur", "GBP", "CAD", "CHF", "JPY", "KRW", "INR", "ILS", "PLN", "XOF", "HRK"]) assert.ok(isCurrencyCode(code), code);
    for (const word of ["pcs", "SFr", "new", "for", "XXX", "", "EURO"]) assert.equal(isCurrencyCode(word), false, word);
  });

  it("stays quick on a long cell", () => {
    const spaces = " ".repeat(200_000);
    const started = Date.now();
    assert.equal(parsePriceInput(`a${spaces}!`).ok, false);
    assert.deepEqual(parsePriceInput(`€${spaces}9`), { ok: true, value: 9, currency: "EUR" });
    assert.ok(Date.now() - started < 1000);
  });
});

describe("the currency of a form", () => {
  const empty = { currency: "", chosen: false };
  it("is filled from the price, and says so", () => {
    assert.equal(currencyForPrice("€9", empty), "EUR");
    assert.equal(currencyNote("€9", { currency: "EUR", chosen: false }), "EUR, from the price you typed.");
    assert.equal(currencyForPrice("£9", { currency: "EUR", chosen: false }), "GBP");
    // Deleting the sign does not undo it; emptying the price does.
    assert.equal(currencyForPrice("9", { currency: "EUR", chosen: false }), "EUR");
    assert.equal(currencyForPrice("", { currency: "EUR", chosen: false }), "");
    assert.equal(currencyForPrice("", { currency: "EUR", chosen: false }, "USD"), "USD");
  });
  it("takes a filled one back when the price gets a sign that is no one currency", () => {
    const typed = (prices: readonly string[], now = empty, offered = "") =>
      prices.reduce((currency, price) => currencyForPrice(price, { ...now, currency }, offered), now.currency);
    assert.equal(typed(["€9", "$", "$9"]), "");
    assert.equal(typed(["€9", "$"]), "");
    assert.equal(typed(["€9", "₽9"]), "");
    assert.equal(typed(["€9", "9"]), "EUR");
    assert.equal(typed(["€9", "€", "€8"]), "EUR");
    assert.equal(typed(["€9", "$9 CAD"]), "CAD");
    // In the app back to the one it offers; a chosen one stays.
    assert.equal(typed(["€9", "$9"], { currency: "USD", chosen: false }, "USD"), "USD");
    assert.equal(typed(["€9", "$9"], { currency: "GBP", chosen: true }), "GBP");
  });
  it("never replaces one the user chose, and says that they differ", () => {
    const usd = { currency: "USD", chosen: true };
    assert.equal(currencyForPrice("€9", usd), "USD");
    assert.equal(currencyNote("€9", usd), "The price says EUR, but this stays USD unless you change it.");
    assert.equal(currencyNote("9 usd", usd), null);
    assert.equal(currencyNote("9", usd), null);
  });
  it("does not guess from a $, nor from a price that is refused", () => {
    for (const price of ["$9", "9", "€12.345", "€"]) {
      assert.equal(currencyForPrice(price, empty), "", price);
      assert.equal(currencyNote(price, empty), null, price);
    }
  });
});
