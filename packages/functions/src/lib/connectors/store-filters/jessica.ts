import type { StoreFilterProduct } from "./types.js";
import { plainTitle } from "./untyped-shops.js";

/**
 * Jessica (jessicacosmetics.com) on WooCommerce. Every shade is titled "<Shade> Custom Colour Nail
 * Polish" or "<Shade> Phēnom Nail Polish" (a gel-look polish that needs no lamp); the first category
 * is whatever comes first in the alphabet ("Christmas", "Bold & Bright"), so the title decides.
 */
const SHADE_REGEX = /^(.+?)\s+(?:custom\s+colou?r|ph[eē]nom)\s+nail\s+polish$/iu;
const COAT_REGEX = /\b(?:base|top)\s+coat\b/i;
const NOT_A_POLISH_REGEX = /\b(?:hand|gift\s+set|dryer|drops|adhesive|kit|set|duo|bundle|remover|lotion|bath|emulsion|bag|case)\b/i;

/** `true` for a shade, `false` for sets, body care and tools, else the generic gate. */
export function isJessicaPolish(product: StoreFilterProduct): boolean | null {
  const title = plainTitle(product);
  if (SHADE_REGEX.test(title) || COAT_REGEX.test(title)) {
    return true;
  }
  return NOT_A_POLISH_REGEX.test(title) ? false : null;
}

/** The shade name without the line; null keeps the title (coats). */
export function parseJessicaTitle(product: StoreFilterProduct): string | null {
  return SHADE_REGEX.exec(plainTitle(product))?.[1].trim() || null;
}
