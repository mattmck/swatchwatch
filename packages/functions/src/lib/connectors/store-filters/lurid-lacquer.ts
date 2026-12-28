import type { StoreFilterProduct } from "./types.js";
import { plainTitle, untypedShopFilter } from "./untyped-shops.js";

/**
 * Lurid Lacquer (luridlacquer.com) leaves the product type empty on two thirds of its polishes. Its
 * named mysteries ("Flickering Flames (shimmer mystery)") hide the color on purpose and are dropped.
 */
export const isLuridLacquerPolish = untypedShopFilter({ shadeTitles: /^make of this terrifying gift$/i });

/** Release and finish notes: "Coyote (PBE Exclusive--Limited Edition)", "Adventure Awaits (magnetic)". */
const TRAILING_NOTE_REGEX = /^(.+?)\s*\((?:PBE\s+Exclusive[^()]*|limited\s+edition|magnetic)\)$/i;

/** The shade name without a trailing release or finish note; null keeps the title. */
export function parseLuridLacquerTitle(product: StoreFilterProduct): string | null {
  return TRAILING_NOTE_REGEX.exec(plainTitle(product))?.[1].trim() || null;
}
