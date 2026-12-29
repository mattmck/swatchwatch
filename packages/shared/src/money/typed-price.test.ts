import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_PURCHASE_PRICE, parsePriceInput } from "./typed-price";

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
