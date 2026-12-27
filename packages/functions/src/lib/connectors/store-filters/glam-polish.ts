import type { StoreFilterProduct } from "./types.js";

/**
 * Glam Polish (glampolish.com.au).
 *
 * The store leaves `product_type` empty (or "What's New?") and tags products with fandoms and
 * collections, so the generic filter kept 7 of its 554 products (2026-12-27). Every polish says
 * "Full Size Nail Polish" in its description; a set says "6 x Full Size Nail Polish".
 */
const POLISH_REGEX = /full\s+size\s+nail\s+polish/i;
const MULTIPACK_REGEX = /\b\d+\s*x\s+full\s+size\s+nail\s+polish/i;
/** Bottles of an unnamed shade, and a shipping listing. */
const NO_SHADE_TITLE_REGEX = /\b(?:mystery|individual\s+shades|black\s+friday)\b/i;
/** Some sets leave out the count: one bottle costs at most 16 AUD, the smallest set 28. */
const MAX_BOTTLE_PRICE = 25;

/** " - Limited Edition", " - Halloween Horror Shop SPECIAL EDITION", " - SHIMMAHS Group Custom". */
const RELEASE_NOTE_REGEX = /\b(?:edition|exclusive|doorbuster|custom)\b/i;
const TRAILING_RELEASE_REGEX = /\s+(?:doorbuster\b.*|\((?:overpour|copy|[^()]*\bedition)[^()]*\))$/i;

function text(value: unknown): string {
  return typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim() : "";
}

function lowestPrice(variants: unknown): number | null {
  const prices = (Array.isArray(variants) ? variants : [])
    .map((variant) => Number.parseFloat(String((variant as { price?: unknown } | null)?.price)))
    .filter((price) => Number.isFinite(price));
  return prices.length > 0 ? Math.min(...prices) : null;
}

/** True for one full-size bottle, false for sets and unnamed shades; the rest defers. */
export function isGlamPolishPolish(product: StoreFilterProduct): boolean | null {
  const body = text(product.body_html);
  if (!POLISH_REGEX.test(body)) {
    return null;
  }
  const price = lowestPrice(product.variants);
  return !(
    MULTIPACK_REGEX.test(body) ||
    NO_SHADE_TITLE_REGEX.test(text(product.title)) ||
    (price !== null && price > MAX_BOTTLE_PRICE)
  );
}

/**
 * "Black Velvet - Black Hearted Beauties Group Custom" → "Black Velvet": everything from the first
 * " - " goes when it names a release. Null keeps the raw title.
 */
export function parseGlamPolishTitle(product: StoreFilterProduct): string | null {
  const title = text(product.title);
  const dash = title.search(/\s?-\s/);
  const head = dash > 0 && RELEASE_NOTE_REGEX.test(title.slice(dash)) ? title.slice(0, dash) : title;
  const name = head.replace(TRAILING_RELEASE_REGEX, "").trim();
  return name && name !== product.title ? name : null;
}
