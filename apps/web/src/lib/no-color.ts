import { resolveDisplayHex, resolveProductCategory, type Polish } from "swatchwatch-shared";

export type ColorPolish = Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "productCategory">;

/** A color polish nobody has a color for, not even a guess. Toppers, coats and tools need none. */
export function hasNoColor(polish: ColorPolish): boolean {
  return resolveProductCategory(polish.productCategory) === "color" && !resolveDisplayHex(polish);
}
