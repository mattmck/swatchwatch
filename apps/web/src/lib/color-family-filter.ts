import { COLOR_FAMILIES, parseColorFamilyParam, toggleInOrder, type ColorFamily } from "swatchwatch-shared";

/** Shared with the Expo app (`packages/shared/src/constants/filter-params.ts`). */
export { parseColorFamilyParam } from "swatchwatch-shared";

/** Serialize families for the URL / API (`red,pink`), or "" when none are selected. */
export function serializeColorFamilies(families: readonly ColorFamily[]): string {
  return parseColorFamilyParam(families.join(",")).join(",");
}

/** Add or remove `family`, keeping canonical order. */
export function toggleColorFamily(families: readonly ColorFamily[], family: ColorFamily): ColorFamily[] {
  return toggleInOrder(families, family, COLOR_FAMILIES);
}

/** CSS background for a family chip swatch: a solid color, or a shifting gradient for multichrome. */
export function colorFamilySwatchBackground(family: ColorFamily, swatchHex: string): string {
  if (family === "multichrome") {
    return "conic-gradient(from 200deg, #2bd2c8, #3d6bff, #a23cff, #ff3d9a, #ffb23d, #2bd2c8)";
  }
  return swatchHex;
}
