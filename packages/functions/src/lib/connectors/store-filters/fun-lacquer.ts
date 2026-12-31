import type { SourceSettings } from "../../source-settings.js";
import type { StoreFilterProduct } from "./types.js";

/**
 * F.U.N Lacquer (funlacquer.com) lists the gel version of a polish as a product of its own, typed
 * "GEL POLISH" or, for some collections, "NAIL POLISH" with "Gel Polish" in the title. Gel is out
 * of scope unless the source sets `includeGel` (decision D26). Loose holo and glitter powders are
 * no polish; the clear polish sold for them is typed as a powder too. The rest defers.
 */

const GEL_REGEX = /\bgel\b/i;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function isFunLacquerPolish(
  product: StoreFilterProduct,
  settings?: Pick<SourceSettings, "includeGel">
): boolean | null {
  const title = text(product.title);
  const type = text(product.product_type);
  if (!settings?.includeGel && (GEL_REGEX.test(title) || GEL_REGEX.test(type))) return false;
  if (/\bpowder\b/i.test(type) && !/\bpolish\b/i.test(title)) return false;
  return null;
}
