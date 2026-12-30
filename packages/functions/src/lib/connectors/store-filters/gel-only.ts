import type { SourceSettings } from "../../source-settings.js";
import type { StoreFilterProduct } from "./types.js";

/**
 * Stores that sell gel next to regular polish: drops what is sold as gel only, unless the source
 * sets `includeGel` (decision D26). Everything else defers to the generic gate.
 *
 * - Kiara Sky (kiarasky.com) lists each color twice, typed "Gel Polish" and "Nail Lacquer".
 * - DND (dndgel.com) types everything "Gel Polish". Most colors are one product with the choices
 *   "Gel Polish & Lacquer", "Gel Polish Only" and "Lacquer Only", so they are regular polish too;
 *   some lines (DC Platinum, 9D Cat Eye) have no such choice.
 */

const GEL_REGEX = /\bgels?\b/i;
const LACQUER_REGEX = /\blacquer\b/i;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** One of the product's choices is a bottle of regular polish on its own. */
function hasLacquerChoice(variants: unknown): boolean {
  return (
    Array.isArray(variants) &&
    variants.some((variant) => {
      const title = text((variant as { title?: unknown } | null)?.title);
      return LACQUER_REGEX.test(title) && !GEL_REGEX.test(title);
    })
  );
}

export function isNotGelOnly(
  product: StoreFilterProduct,
  settings?: Pick<SourceSettings, "includeGel">
): boolean | null {
  if (settings?.includeGel || !GEL_REGEX.test(text(product.product_type))) {
    return null;
  }
  return hasLacquerChoice(product.variants) ? null : false;
}
