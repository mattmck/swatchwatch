import type { StoreFilterProduct } from "./types.js";
import { plainTitle, untypedShopFilter } from "./untyped-shops.js";

/** Arcana Lacquer (arcanalacquer.com) leaves the product type empty on about a fifth of its polishes. */
export const isArcanaLacquerPolish = untypedShopFilter({});

/**
 * Its scented top coats are named like shades ("Polished Elixir - Long Rest") and say what they are
 * only in the description, so the name gets the words the category is read from.
 */
export function parseArcanaLacquerTitle(product: StoreFilterProduct): string | null {
  const title = plainTitle(product);
  return /^polished\s+elixir\b(?!.*\btop\s*coat\b)/i.test(title) ? `${title} Top Coat` : null;
}
