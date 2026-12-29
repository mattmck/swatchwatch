/**
 * Pure helpers for the dashboard's collection stats panels (issue #271). The panels live in
 * `components/stats/`; data comes from `GET /api/stats/collection` (`getCollectionStats`).
 */
import {
  countsForWear,
  currencyKey,
  formatMonthOf,
  sharePercent,
  type CollectionStatsResponse,
  type Polish,
} from "swatchwatch-shared";
import { canLogPolish } from "./mani-log";

/** What the panels share with the Expo app's Insights (`packages/shared/src/stats/collection-panels.ts`). */
export {
  barPercent,
  currencyKey,
  currencyLabel,
  findCostPerWear,
  findSpend,
  formatMoney,
  formatWornDate,
  polishCount as countPolishes,
  sharePercent,
  statsCurrencies as currencyOptions,
  statsDisplayHex,
} from "swatchwatch-shared";

/**
 * The untried figure as the dashboard's tile and the "Worn vs waiting" panel both show it; null when
 * there is no color polish to count.
 */
export function untriedSummary(
  stats: Pick<CollectionStatsResponse, "untried">
): { percent: string; detail: string } | null {
  const { owned, untried } = stats.untried;
  if (owned === 0) return null;
  return {
    percent: `${sharePercent(untried, owned)}%`,
    detail: `${untried.toLocaleString()} of ${owned.toLocaleString()} color ${owned === 1 ? "polish" : "polishes"} never tried`,
  };
}

/**
 * Why "waiting" (never in a mani) and "untried" (no tried date) can differ, or null when they agree:
 * undoing a mani leaves its polishes tried, and the user can mark a polish either way by hand.
 */
export function untriedNote({ untried, wornVsWaiting }: Pick<CollectionStatsResponse, "untried" | "wornVsWaiting">): string | null {
  if (wornVsWaiting.waiting > untried.untried) {
    return "Some polishes are marked as tried but are in no mani: undoing a mani leaves its polishes tried. To change that, choose Mark as untried in the polish's ⋯ menu in your collection.";
  }
  if (wornVsWaiting.waiting < untried.untried) return "Some polishes in your mani log are marked as untried.";
  return null;
}

/** Something the user can add so that the stats have more to show. */
export type StatsStep = "price" | "mani" | "polish";

/** Which panels have something to show, and the steps that fill the others (#1017): one card asks, not every empty panel. */
export function statsLayout(
  stats: Pick<CollectionStatsResponse, "spend" | "mostWorn" | "untried">,
  { maniLog }: { maniLog: boolean }
): { spend: boolean; worn: boolean; mostWorn: boolean; costPerWear: boolean; steps: StatsStep[] } {
  const spend = stats.spend.currencies.length > 0;
  const mostWorn = maniLog && stats.mostWorn.length > 0;
  const worn = maniLog && stats.untried.owned > 0;
  const steps: StatsStep[] = [];
  if (!spend) steps.push("price");
  if (maniLog && !mostWorn) steps.push(worn ? "mani" : "polish");
  return { spend, worn, mostWorn, costPerWear: spend && mostWorn, steps };
}

/**
 * The polish a "Log a mani" link starts the form with, since the form opens for a polish
 * (`/manis?log=`): the first of `owned` whose wear these stats count. With a currency, one that has a
 * price in it and no wears yet, so that logging it gives a cost per wear.
 */
export function polishToLog(owned: readonly Polish[], currency?: string): Polish | undefined {
  return owned.find(
    (polish) =>
      canLogPolish(polish) &&
      countsForWear(polish.productCategory) &&
      (currency === undefined ||
        (typeof polish.purchasePrice === "number" &&
          currencyKey(polish.purchaseCurrency ?? null) === currency &&
          !polish.wearCount))
  );
}

/** The mani form with `polish` picked. */
export function logManiHref(polish: Pick<Polish, "id">): string {
  return `/manis?log=${polish.id}`;
}

/** `2026-10` → `Oct` (axis label). */
export const formatMonthShort = (month: string): string => formatMonthOf(month);

/** `2026-10` → `October 2026` (tooltips and the table view). */
export const formatMonthLong = (month: string): string => formatMonthOf(month, { month: "long", year: "numeric" });

export interface RingArc {
  /** Stroke length of the filled ("worn") arc. */
  filled: number;
  /** Remaining circumference (the track). */
  gap: number;
  circumference: number;
}

/**
 * Stroke-dash values for a one-value ring (meter) of radius `r`. The filled arc is clamped to
 * the circumference, so rounding never draws past the start.
 */
export function ringArc(part: number, total: number, r: number): RingArc {
  const circumference = 2 * Math.PI * r;
  const fraction = total > 0 ? Math.min(1, Math.max(0, part / total)) : 0;
  const filled = circumference * fraction;
  return { filled, gap: circumference - filled, circumference };
}

/** Columns a printed amount can cover on a phone. */
const LABEL_COLUMNS = 3;

/**
 * Months whose amount is printed on the chart: the largest one, and the latest one with spend when its
 * amount touches neither the other one nor a taller bar beside it. The table has them all.
 */
export function labelledMonths(entries: Array<{ month: string; total: number }>): Set<string> {
  const labelled = new Set<string>();
  let max = -1;
  let latest = -1;
  entries.forEach((entry, index) => {
    if (entry.total <= 0) return;
    if (max < 0 || entry.total > entries[max].total) max = index;
    latest = index;
  });
  if (max >= 0) labelled.add(entries[max].month);
  // Nothing comes after the latest month with spend, so only the bars before it can be in the way.
  const beside = entries.slice(Math.max(0, latest - LABEL_COLUMNS + 1), Math.max(0, latest));
  if (latest - max >= LABEL_COLUMNS && beside.every((entry) => entry.total <= entries[latest].total)) {
    labelled.add(entries[latest].month);
  }
  return labelled;
}

/** True when the collection has no inventory rows at all. */
export function isEmptyCollection(stats: CollectionStatsResponse): boolean {
  return stats.totals.total === 0;
}
