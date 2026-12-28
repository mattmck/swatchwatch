import type { StoreFilterProduct } from "./types.js";
import { lowestPrice, plainTitle, untypedShopFilter } from "./untyped-shops.js";

/**
 * Jen & Berries (jandberries.com) types most polishes "Nail Polish" and leaves the rest empty, next
 * to its magnet system (SnazzyMag), monthly boxes and merch. Shade names are lower case on purpose.
 */
const NOT_A_SHADE_REGEX = /^snazzymag\b|\bkeychains?\b|^prototypes$/i;
/** A whole collection sold as one "Nail Polish" ("q's winter wonderland - full") costs far more than a bottle. */
const MAX_POLISH_PRICE = 20;

const untyped = untypedShopFilter({});

/** `false` for magnets, prototypes and whole collections, `true` for an untyped shade, else the generic gate. */
export function isJenAndBerriesPolish(product: StoreFilterProduct): boolean | null {
  if (NOT_A_SHADE_REGEX.test(plainTitle(product)) || (lowestPrice(product.variants) ?? 0) > MAX_POLISH_PRICE) {
    return false;
  }
  return untyped(product);
}
