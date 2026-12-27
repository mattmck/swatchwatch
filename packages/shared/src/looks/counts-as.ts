import { classifyHexColorFamily } from "../color/color-family";
import { hexToOklab, oklabToHex } from "../color/oklab";

/**
 * Lightness between two colors that stand for one black. Under twice the 0.055 of
 * `TREND_MAX_DISTANCE`, so the areas around them overlap and no black falls between two.
 */
const BLACK_STEP = 0.07;

/**
 * The colors a polish may be close to, to count as `hex` in a look that promises its colors: the
 * color itself and, for a black, the same black made darker step by step down to #000000.
 *
 * OKLAB spreads the darkest colors far apart: #0A0A0A and #000000 are 0.145 apart, more than coral and
 * orange, and look the same on a nail. Nothing darker than a black is another color, so there the limit
 * holds for the tint only. Lighter colors need none of this: every white and every silver in the
 * catalog is within the limit of a set's white or silver.
 *
 * A list of colors, not a formula, so the API applies the same rule: `nearHex=<these>&within=<limit>`.
 */
export function colorsCountedAs(hex: string): string[] {
  if (classifyHexColorFamily(hex) !== "black") return [hex];
  const { L, a, b } = hexToOklab(hex);
  const steps = Math.ceil(L / BLACK_STEP);
  const darker = Array.from({ length: steps }, (_, i) => i / steps).map((share) =>
    oklabToHex({ L: L * share, a: a * share, b: b * share }).toUpperCase()
  );
  return [hex, ...new Set(darker.filter((dark) => dark !== hex))];
}
