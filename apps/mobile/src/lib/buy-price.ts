import { formatListAmount, formatListPriceAsOf, listPriceOf, type ListPriceFields } from "swatchwatch-shared";

/**
 * The brand's list price next to "Buy from <brand>" (`buyPrice` / `buyCurrency` / `buyPriceSeenAt`): what the brand's
 * store listed when SwatchWatch last fetched the product, never what the user paid. As on the web.
 */

/** e.g. `$12.50 · as of Oct 21, 2026`; null without both a price and an ISO currency. */
export function formatBuyPriceLine(fields: ListPriceFields | null | undefined, locale?: string): string | null {
  const price = listPriceOf(fields);
  if (!price) return null;
  return [formatListAmount(price.amount, price.currency, locale), formatListPriceAsOf(fields?.buyPriceSeenAt, locale)].filter(Boolean).join(" · ");
}
