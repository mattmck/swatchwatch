import { it } from "node:test";
import assert from "node:assert/strict";
import { formatPrice } from "./price-text";

it("formatPrice writes an amount in its own currency, a code that is none after it, and nothing for no price", () => {
  assert.equal(formatPrice(12.5, "USD", "en-US"), "$12.50");
  assert.equal(formatPrice(1234, "EUR", "en-US"), "€1,234.00");
  assert.equal(formatPrice(12.5, null), "12.50");
  assert.equal(formatPrice(3, "usd"), "3.00 usd");
  assert.equal(formatPrice(0, "USD", "en-US"), "$0.00");
  for (const none of [null, undefined, Number.NaN, Infinity]) assert.equal(formatPrice(none, "USD"), null);
});
