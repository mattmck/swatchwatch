import { wishlistValueViewFromTotals, type ListPriceFields, type Polish, type WishlistValueStats, type WishlistValueView } from "swatchwatch-shared";

/** What the wishlist adds up to, in the brands' list prices: shared with the web (`packages/shared/src/money/wishlist-value.ts`). */
export { wishlistValueView, type WishlistValueView } from "swatchwatch-shared";

/** The same from the collection stats, where the server has added it up. */
export function wishlistStatsView(stats: WishlistValueStats, locale?: string): WishlistValueView {
  return wishlistValueViewFromTotals(stats.count, stats.listPrices, locale);
}

/** Only the price fields of each wishlist row: a small payload for the persisted cache. */
export function slimWishlistRows(rows: readonly Polish[]): ListPriceFields[] {
  return rows.map((row) => ({
    buyPrice: row.buyPrice ?? null,
    buyCurrency: row.buyCurrency ?? null,
    buyPriceSeenAt: row.buyPriceSeenAt ?? null,
  }));
}

/** api-cache key for the slim wishlist rows (per user, an inventory cache key). */
export const WISHLIST_VALUE_CACHE_KEY = "wishlist-value";
