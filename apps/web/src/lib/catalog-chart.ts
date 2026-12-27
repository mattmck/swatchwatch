import {
  classifyHexColorFamily,
  COLOR_FAMILY_LABELS,
  colorDistance,
  generateHarmonyColors,
  type CatalogColor,
  type HarmonyType,
} from "swatchwatch-shared";
import { rackOf, type RackTip } from "@/lib/polish-paint";

export const CHART_ROWS = 5;
/** On a computer; a tablet shows two of every three columns and a phone one (`catalog-chart.tsx`). */
export const CHART_COLUMNS = 30;
const CELLS = CHART_ROWS * CHART_COLUMNS;

/** With fewer colors than this the closest "opposite" can be nothing like one, so the demo is left out. */
export const MIN_COLORS_FOR_MATCHES = 100;

/** The sample in the order of the dashboard's chart: by hue, light to dark down each column, greys last. */
export function chartTips(colors: readonly CatalogColor[]): RackTip[] {
  const known = colors.map(({ hex, finishes }) => ({ hex, finishes, family: classifyHexColorFamily(hex) }));
  return rackOf(known, CHART_ROWS, CELLS);
}

/** One entry per place in the chart. A small catalog paints some of them, evenly, and leaves the rest bare. */
export function chartCells(colors: readonly CatalogColor[]): Array<RackTip | null> {
  const tips = chartTips(colors);
  const cells: Array<RackTip | null> = Array.from({ length: CELLS }, () => null);
  tips.forEach((tip, index) => {
    cells[Math.floor((index * CELLS) / tips.length)] = tip;
  });
  return cells;
}

/** `count` tips to start from, evenly over the hues: a middle one of the columns they come from. */
export function startingTips(tips: readonly RackTip[], count: number): RackTip[] {
  return Array.from({ length: count }, (_, index) => tips[Math.floor(((index + 0.2) * tips.length) / count)]!);
}

/** The polishes closest to each color that goes with `from`, `perTarget` for each, none twice. */
export function matchesFor(from: RackTip, harmony: HarmonyType, tips: readonly RackTip[], perTarget: number): RackTip[] {
  const left = tips.filter((tip) => tip.hex !== from.hex);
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
