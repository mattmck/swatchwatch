/**
 * A color in plain words, for people (#1016, #1088): a hex code means nothing to most of them. On top of
 * `describeHexColor`, which Looks uses for its sentences.
 */
import { describeHexColor } from "../looks/color-words";
import { classifyHexColorFamily, hexToOklch } from "./color-family";

/**
 * A clear orange-red just under the lightness where the coral family starts, such as #E8664D: people
 * call it coral, not red (#1016). Only the word: the family is a stored column and a filter. The very
 * saturated ones (orange-red, scarlet) and the darker ones stay red.
 */
function readsAsCoral(hex: string): boolean {
  const { L, C, h } = hexToOklch(hex);
  return L >= 0.64 && L < 0.68 && h >= 28 && h < 45 && C >= 0.13 && C < 0.2;
}

/** "dark blue", "coral"; "unknown color" for what is no `#RRGGBB`. */
export function colorInWords(hex: string | null | undefined): string {
  if (!hex || !classifyHexColorFamily(hex)) return "unknown color";
  return readsAsCoral(hex) ? "coral" : describeHexColor(hex);
}

/** The same at the start of a line: "Dark blue". */
export function colorTitle(hex: string | null | undefined): string {
  const words = colorInWords(hex);
  return words[0].toUpperCase() + words.slice(1);
}
