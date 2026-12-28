import type { OKLab } from "./oklab";
import { paleNeutralShare } from "./photo-match-distance";

/**
 * How far apart two polishes look on the nail (#1041), on the OKLAB scale;
 * `dupeColorGrade` (./dupes.ts) grades it. Plain OKLAB distance adds lightness and tint up as if a step in
 * either were as easy to see. In 80 pairs of catalog colors judged side by side they are not: colors
 * a lightness step of 0.05 apart still pass for the same polish, while 0.025 of tint is already
 * another color (pink and peach, navy and black, dark green and teal). So:
 *
 * - **tint counts twice** (`TINT_WEIGHT`), as the CSS Color 4 "deltaEOK2" does;
 * - between two **pale, nearly colorless** shades it counts three times, by the limits of Photo Match
 *   (`paleNeutralShare`): there the tint is all there is to tell them apart;
 * - below `DARK_FROM_LIGHTNESS` **lightness counts a quarter**. OKLAB spreads the darkest colors far
 *   apart (#000000 and #0A0A0A are 0.145), though both are a black creme. Their tint counts in full,
 *   so a navy or a dark plum is no dupe of a black.
 *
 * It is symmetric: "a dupe of" must hold both ways round.
 */
const TINT_WEIGHT = 2;
const PALE_EXTRA_TINT_WEIGHT = 1;
const DARK_FROM_LIGHTNESS = 0.3;
const DARK_LIGHTNESS_WEIGHT = 1 / 4;

const seenLightness = (L: number) =>
  L >= DARK_FROM_LIGHTNESS ? L : DARK_FROM_LIGHTNESS - (DARK_FROM_LIGHTNESS - L) * DARK_LIGHTNESS_WEIGHT;

export function dupeDistance(a: OKLab, b: OKLab): number {
  const tint = Math.hypot(a.a - b.a, a.b - b.b);
  const weight = TINT_WEIGHT + PALE_EXTRA_TINT_WEIGHT * paleNeutralShare((a.L + b.L) / 2, a, b);
  return Math.hypot(seenLightness(a.L) - seenLightness(b.L), tint * weight);
}
