import type { CatalogStatsResponse } from "swatchwatch-shared";

/** Below either of these the landing page says nothing: a small number would undersell the app. */
export const MIN_BRANDS_SHOWN = 25;
export const MIN_POLISHES_SHOWN = 1000;

function roundedDown(count: number, step: number): string {
  return `${(Math.floor(count / step) * step).toLocaleString("en-US")}+`;
}

/** "120+ brands and 14,000+ polishes so far", never more than there are; null below the floor. */
export function catalogCountsLine(stats: Pick<CatalogStatsResponse, "brands" | "shades">): string | null {
  if (!(stats.brands >= MIN_BRANDS_SHOWN && stats.shades >= MIN_POLISHES_SHOWN)) return null;
  return `${roundedDown(stats.brands, stats.brands < 50 ? 5 : 10)} brands and ${roundedDown(stats.shades, 500)} polishes so far`;
}
