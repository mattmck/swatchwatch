import {
  classifyHexColorFamily,
  COLOR_FAMILY_LABELS,
  colorDistance,
  generateHarmonyColors,
  hexToOklab,
  oklabDistance,
  type CatalogColor,
  type HarmonyType,
} from "swatchwatch-shared";
import { rackOf, type RackTip } from "@/lib/polish-paint";
import sample from "./catalog-sample.json";

export const CHART_ROWS = 5;
/** On a computer; a tablet shows two of every three columns and a phone one (`catalog-chart.tsx`). */
const CHART_COLUMNS = 30;
const CELLS = CHART_ROWS * CHART_COLUMNS;

/**
 * 150 real polishes, copied from an answer of `GET /api/catalog/stats` for a full catalog (brand and
 * photo colors only). They are in the page itself, so the chart is whole before the API answers, when
 * it does not, and while the catalog is small.
 */
export const BUILT_IN_COLORS: readonly CatalogColor[] = sample.map(([hex, ...finishes]) => ({ hex: hex!, finishes }));

/** The sample in the order of the dashboard's chart: by hue, light to dark down each column, greys last. */
export function chartTips(colors: readonly CatalogColor[]): RackTip[] {
  const known = colors.map(({ hex, finishes }) => ({ hex, finishes, family: classifyHexColorFamily(hex) }));
  return rackOf(known, CHART_ROWS, CELLS);
}

/**
 * The built-in colors with the live ones in place of those closest to them: a full catalog replaces
 * them all, a small one only a few, and the chart always has the same number, over all hues.
 */
export function withLiveColors(live: readonly CatalogColor[]): CatalogColor[] {
  const colors = [...BUILT_IN_COLORS];
  const builtIn = colors.map(({ hex }, index) => ({ index, lab: hexToOklab(hex) }));
  const usable = new Map(live.filter(({ hex }) => /^#[0-9a-f]{6}$/i.test(hex)).map((color) => [color.hex, color]));
  for (const color of [...usable.values()].slice(0, colors.length)) {
    const lab = hexToOklab(color.hex);
    let nearest = 0;
    builtIn.forEach((candidate, at) => {
      if (oklabDistance(candidate.lab, lab) < oklabDistance(builtIn[nearest]!.lab, lab)) nearest = at;
    });
    colors[builtIn.splice(nearest, 1)[0]!.index] = color;
  }
  return colors;
}

/** `count` tips to start from, evenly over the hues: a middle one of the columns they come from. */
export function startingTips(tips: readonly RackTip[], count: number): RackTip[] {
  return Array.from({ length: count }, (_, index) => tips[Math.floor(((index + 0.2) * tips.length) / count)]!);
}

/** Greys go with everything, so they are no answer to what is opposite a color. */
function hasHue(hex: string): boolean {
  const { a, b } = hexToOklab(hex);
  return Math.hypot(a, b) > 0.03;
}

/** The polishes closest to each color that goes with `from`, `perTarget` for each, no greys and none twice. */
export function matchesFor(from: RackTip, harmony: HarmonyType, tips: readonly RackTip[], perTarget: number): RackTip[] {
  const left = tips.filter((tip) => tip.hex !== from.hex && hasHue(tip.hex));
  return generateHarmonyColors(from.hex, harmony).flatMap((target) => {
    left.sort((x, y) => colorDistance(x.hex, target) - colorDistance(y.hex, target));
    return left.splice(0, perTarget);
  });
}

/** The color in a word, for screen readers. */
export function colorWord(hex: string): string {
  const family = classifyHexColorFamily(hex);
  return family ? COLOR_FAMILY_LABELS[family] : "Color";
}
