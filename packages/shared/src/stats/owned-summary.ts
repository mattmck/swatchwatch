import { COLOR_FAMILIES, type ColorFamily } from "../color/color-family";
import type { OwnedSummaryStats } from "../types/stats";
import { resolveProductCategory } from "../constants/product-categories";
import { resolveShownOwnFinishes } from "../types/polish";

/** One owned polish, as `summarizeOwned` reads it. */
export interface OwnedSummaryRow {
  /** Brand id or name: only compared. */
  brand: string;
  rating: number | null;
  finish: string | null;
  finishes: string[] | null;
  family: ColorFamily | null;
  category: string | null;
  /** Display hex. */
  hex: string | null;
  /** The hex is only a guess from the name. */
  estimated: boolean;
}

/**
 * What the dashboard shows of the owned polishes. The API runs it over the whole collection
 * (`CollectionStatsResponse.owned`), the web over a collection small enough to be fully loaded.
 */
export function summarizeOwned(rows: readonly OwnedSummaryRow[]): OwnedSummaryStats {
  const finishes = new Map<string, number>();
  const families = new Map<ColorFamily, number>();
  const colors: OwnedSummaryStats["colors"] = [];
  const ratings: number[] = [];
  for (const row of rows) {
    const own = resolveShownOwnFinishes(row);
    for (const finish of own) finishes.set(finish, (finishes.get(finish) ?? 0) + 1);
    if (row.family) families.set(row.family, (families.get(row.family) ?? 0) + 1);
    if (row.rating !== null) ratings.push(Number(row.rating));
    if (row.hex && resolveProductCategory(row.category) !== "topper") {
      colors.push({ hex: row.hex, finishes: own, family: row.family, ...(row.estimated ? { estimated: true } : {}) });
    }
  }
  return {
    count: rows.length,
    brands: new Set(rows.map((row) => row.brand)).size,
    rating: {
      average: ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length : null,
      count: ratings.length,
    },
    finishes: [...finishes].map(([finish, count]) => ({ finish, count })).sort((a, b) => b.count - a.count),
    families: COLOR_FAMILIES.flatMap((family) => (families.has(family) ? [{ family, count: families.get(family)! }] : [])),
    colors,
  };
}
