import type { StoreFilterProduct } from "./types.js";
import { plainTitle } from "./untyped-shops.js";

/** Lumen (lumennails.com) types everything it puts in a bottle "Nail polish", mysteries and a full collection too. */
const NOT_ONE_POLISH_REGEX = /\bover\s*pour\b|\bmystery\b|^the\s+complete\b/i;

/** `false` for mysteries and the complete collection, else the generic gate. */
export function isLumenPolish(product: StoreFilterProduct): boolean | null {
  return NOT_ONE_POLISH_REGEX.test(plainTitle(product)) ? false : null;
}

/** Coats named like shades: only the description says what they are, so the name gets the words the category is read from. */
const COATS: Readonly<Record<string, string>> = {
  "prism seal": "Prism Seal Top Coat",
  "illume lift": "Illume Lift Base Coat",
  "lunar canvas": "Lunar Canvas Base Coat",
};

/** The coat's full name, and "Topcoat" where the shop wrote "Topcaot"; null keeps the title. */
export function parseLumenTitle(product: StoreFilterProduct): string | null {
  const title = plainTitle(product);
  return COATS[title.toLowerCase()] ?? (/\btopcaot\b/i.test(title) ? title.replace(/\btopcaot\b/i, "Topcoat") : null);
}
