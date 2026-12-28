import type { StoreFilterProduct } from "./types.js";
import { plainTitle } from "./untyped-shops.js";

/**
 * Clionadh Cosmetics (clionadhcosmetics.com) sells more eyeshadow than polish, but types its
 * polishes "Nail Polish", so the generic gate is enough. Its titles carry the line and the product:
 * "Cemetery Nail Lacquer", "Euphoric | Juicy Jelly Nail Lacquer", "Ginto | Maggie's Mocktails".
 */
const NAME_REGEX = /^([^|]+?)(?:\s*\|.*|\s+nail\s+lacquer)$/i;

/** The shade name without the line and "Nail Lacquer"; null keeps the title. */
export function parseClionadhTitle(product: StoreFilterProduct): string | null {
  return NAME_REGEX.exec(plainTitle(product))?.[1].trim() || null;
}
