import {
  formatListAmount,
  formatListPriceAsOf,
  formatListPriceSummary,
  formatWishlistValueLine,
  sumListPrices,
  type ListPriceFields,
  type ListPriceTotals,
} from "./price-totals";

/**
 * What the wishlist adds up to in both apps (#437, #1088), from the brands' list prices (`buyPrice` / `buyCurrency`): one
 * total per currency, never converted or summed across currencies; polishes without a known price
 * are counted, never guessed. Computed from every wishlist row (not the visible page).
 */
export interface WishlistValueView {
  /** "12 polishes · $148.00 (9 priced) + €20.00 (2) · 1 without a price". */
  line: string;
  /** "$148.00 (9 priced) + €20.00 (2) · 1 without a price", or null for an empty wishlist. */
  summary: string | null;
  /** "$148.00 + €20.00", the amounts alone for a small space, or null when nothing is priced. */
  amounts: string | null;
  /** "as of Oct 21, 2026" for the newest price, or null when no row carries a fetch date. */
  asOf: string | null;
  /** True when at least one row has a price. */
  hasPrices: boolean;
}

export function wishlistValueView(rows: ReadonlyArray<ListPriceFields>, locale?: string): WishlistValueView {
  return wishlistValueViewFromTotals(rows.length, sumListPrices(rows), locale);
}

/**
 * The same view from totals the API already summed (`CollectionStatsResponse.wishlist`), so no
 * client has to fetch every wishlist row.
 */
export function wishlistValueViewFromTotals(count: number, totals: ListPriceTotals, locale?: string): WishlistValueView {
  return {
    line: formatWishlistValueLine(count, totals, locale),
    summary: formatListPriceSummary(totals, locale),
    amounts: totals.byCurrency.map((g) => formatListAmount(g.total, g.currency, locale)).join(" + ") || null,
    asOf: formatListPriceAsOf(totals.latestSeenAt, locale),
    hasPrices: totals.byCurrency.length > 0,
  };
}
