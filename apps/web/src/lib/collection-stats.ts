/**
 * Pure helpers for the dashboard's collection stats panels (issue #271). The panels live in
 * `components/stats/`; data comes from `GET /api/stats/collection` (`getCollectionStats`).
 */
import type {
  CollectionStatsResponse,
  CostPerWearCurrency,
  CurrencySpend,
  Polish,
} from "swatchwatch-shared";
import { countsForWear, resolveDisplayHex } from "swatchwatch-shared";
import { formatPurchasePrice } from "./inventory-status";
import { canLogPolish } from "./mani-log";

/** Stable key for a currency group; `null` (no currency recorded) becomes `""`. */
export function currencyKey(currency: string | null): string {
  return currency ?? "";
}

/** Label for a currency group in controls and captions. */
export function currencyLabel(currency: string | null): string {
  return currency ?? "No currency";
}

/** Money in one currency, e.g. `$12.50`; prices without a currency print as plain `12.50`. */
export function formatMoney(amount: number, currency: string | null): string {
  return formatPurchasePrice(amount, currency) ?? "—";
}

/**
 * Currency groups across the spend and cost-per-wear sections, in API order (spend first),
 * without duplicates. Every money panel shows one currency at a time.
 */
export function currencyOptions(stats: CollectionStatsResponse): Array<string | null> {
  const seen = new Set<string>();
  const out: Array<string | null> = [];
  for (const currency of [
    ...stats.spend.currencies.map((group) => group.currency),
    ...stats.costPerWear.currencies.map((group) => group.currency),
  ]) {
    const key = currencyKey(currency);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(currency);
  }
  return out;
}

export function findSpend(stats: CollectionStatsResponse, key: string): CurrencySpend | undefined {
  return stats.spend.currencies.find((group) => currencyKey(group.currency) === key);
}

export function findCostPerWear(
  stats: CollectionStatsResponse,
  key: string
): CostPerWearCurrency | undefined {
  return stats.costPerWear.currencies.find((group) => currencyKey(group.currency) === key);
}

/** Bar length as a percentage of the largest value, exactly in proportion. */
export function barPercent(value: number, max: number): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(100, (value / max) * 100);
}

/** `1 polish`, `3 polishes`. */
export function countPolishes(count: number): string {
  return `${count.toLocaleString()} ${count === 1 ? "polish" : "polishes"}`;
}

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

const MONTH_FORMAT_SHORT = new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" });
const MONTH_FORMAT_LONG = new Intl.DateTimeFormat(undefined, {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function monthDate(month: string): Date | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
}

/** `2026-10` → `Oct` (axis label). */
export function formatMonthShort(month: string): string {
  const date = monthDate(month);
  return date ? MONTH_FORMAT_SHORT.format(date) : month;
}

/** `2026-10` → `October 2026` (tooltips and the table view). */
export function formatMonthLong(month: string): string {
  const date = monthDate(month);
  return date ? MONTH_FORMAT_LONG.format(date) : month;
}

/** ISO timestamp → `Oct 10, 2026` (UTC, since wear dates are stored as midnight UTC). */
export function formatWornDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/** Whole-number share, e.g. 2 of 3 → 67; null when the total is 0. */
export function sharePercent(part: number, total: number): number | null {
  if (!(total > 0)) return null;
  return Math.round((part / total) * 100);
}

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

/** Swatch color for a stats entry (vendor > detected > name, like `resolveDisplayHex`). */
export function statsDisplayHex(entry: {
  vendorHex: string | null;
  detectedHex: string | null;
  nameHex: string | null;
}): string | undefined {
  return resolveDisplayHex({
    vendorHex: entry.vendorHex ?? undefined,
    detectedHex: entry.detectedHex ?? undefined,
    nameHex: entry.nameHex ?? undefined,
  });
}

/** True when the collection has no inventory rows at all. */
export function isEmptyCollection(stats: CollectionStatsResponse): boolean {
  return stats.totals.total === 0;
}
