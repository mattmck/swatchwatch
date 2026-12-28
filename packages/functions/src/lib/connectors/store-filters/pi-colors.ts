import { stripHtml } from "./shared.js";
import type { StoreFilterProduct } from "./types.js";
import { plainTitle } from "./untyped-shops.js";

/**
 * PI Colors (picolors.com) sells its own polish next to soap, scrubs and lip care. The product type
 * is "simple" or "variation" on everything, left over from another shop system, so it says nothing.
 */

/** Never one polish. Cuticle oil and butter are left to the generic gate (treatments). */
const NOT_A_POLISH_REGEX = /\b(?:soap|scrub|scoops|gift\s*cards?|mystery\s+polish)\b/i;

/** `false` for soap, scrubs and mystery bottles, `true` for a product described as a polish, else the generic gate. */
export function isPiColorsPolish(product: StoreFilterProduct): boolean | null {
  const title = plainTitle(product);
  if (NOT_A_POLISH_REGEX.test(title)) {
    return false;
  }
  return !/\bcuticle\b/i.test(title) && /\bpolish\b/i.test(stripHtml(product.body_html)) ? true : null;
}

/** "Lagoon.400 Teal Nail Polish": the shade's own number is part of its name, the color is not. */
const NUMBERED_REGEX = /^(.+?\.\d{3})\s+.*\bnail\s+polish(?:\s+topper)?$/i;
/** "It Was Agatha All Along Purple Nail Polish": no number, so only color words are cut. */
const COLOR_WORDS_REGEX =
  /^(.+?)(?:\s+(?:pale|light|deep|red|orange|coral|yellow|gold|green|teal|blue|purple|pink|brown|black|white|gr[ae]y))+\s+nail\s+polish(?:\s+topper)?$/i;

/** The shade name without the color and "Nail Polish" the shop adds; null keeps the title. */
export function parsePiColorsTitle(product: StoreFilterProduct): string | null {
  const title = plainTitle(product);
  return (NUMBERED_REGEX.exec(title) ?? COLOR_WORDS_REGEX.exec(title))?.[1].trim() || null;
}
