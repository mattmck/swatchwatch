import { describeHexColor, hexToOklch } from "swatchwatch-shared";

/**
 * A clear orange-red just under the lightness where the coral family starts, such as #E8664D: people
 * call it coral, not red (#1016; the web's `match-utils.ts` has the same rule). Only the word: the family
 * is a stored column and a filter.
 */
function readsAsCoral(hex: string): boolean {
  const { L, C, h } = hexToOklch(hex);
  return L >= 0.64 && L < 0.68 && h >= 28 && h < 45 && C >= 0.13 && C < 0.2;
}

/** A color in plain words, "dark blue": a hex code means nothing to most people. */
export function colorWords(hex: string): string {
  return readsAsCoral(hex) ? "coral" : describeHexColor(hex);
}

/** The same at the start of a line: "Dark blue". */
export function colorTitle(hex: string): string {
  const words = colorWords(hex);
  return words[0].toUpperCase() + words.slice(1);
}
