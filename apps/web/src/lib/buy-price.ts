import { formatListAmount, listPriceOf, sumListPrices, type ListPriceFields, type ListPriceSubtotal } from "swatchwatch-shared";

/**
 * Brand list prices next to "Buy from brand" links (`buyPrice` / `buyCurrency` /
 * `buyPriceSeenAt` from the API). These are what the brand's store listed when SwatchWatch last
 * fetched the product, never what the user paid, and are never converted or summed across
 * currencies (same rule as the collection stats).
 */

export type BuyPriceFields = ListPriceFields;

/** A displayable price: amount + ISO currency, or null when either is missing; and "as of Oct 21, 2026" for its fetch date. */
export { formatListPriceAsOf as buyPriceAsOf, listPriceOf as buyPriceOf } from "swatchwatch-shared";

/** e.g. `$12.50`; null when the polish has no price with a currency. */
export function formatBuyPrice(fields: BuyPriceFields | null | undefined): string | null {
  const price = listPriceOf(fields);
  return price && formatListAmount(price.amount, price.currency);
}

export type BuyPriceSubtotal = ListPriceSubtotal;

/**
 * Per-currency subtotals of the priced items, largest group first (then by currency code), plus
 * how many items have no usable price. Amounts in different currencies are never added together.
 * Thin wrapper over the shared `sumListPrices` (also used by the wishlist value lines).
 */
export function buyPriceSubtotals(items: ReadonlyArray<BuyPriceFields | null | undefined>): {
  subtotals: BuyPriceSubtotal[];
  unpricedCount: number;
} {
  const { byCurrency, unpricedCount } = sumListPrices(items);
  return { subtotals: byCurrency, unpricedCount };
}
