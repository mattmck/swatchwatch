/**
 * What the Insights screen (`app/(app)/insights.tsx`) says of `GET /api/stats/collection`. The panels' rules are shared
 * with the web's dashboard (`packages/shared/src/stats/collection-panels.ts`).
 */
import { barPercent as exactBarPercent, currencyKey, formatMonthOf, sharePercent, type CollectionStatsResponse } from "swatchwatch-shared";

export {
  currencyKey,
  currencyLabel,
  findCostPerWear,
  findSpend,
  formatMoney,
  formatWornDate,
  polishCount,
  sharePercent,
  statsCurrencies as currencyOptions,
  statsDisplayHex,
} from "swatchwatch-shared";

/** The selected currency key when it still exists, else the first group's (or `""`). */
export function resolveCurrencyKey(options: (string | null)[], selected: string | null): string {
  if (selected !== null && options.some((c) => currencyKey(c) === selected)) return selected;
  return currencyKey(options[0] ?? null);
}

/** On a phone an amount that is not zero is never drawn thinner than this, so it stays visible. */
export const barPercent = (value: number, max: number, minPercent = 2): number => exactBarPercent(value, max, minPercent);

/** `2026-10` → `Oct` (bar label). */
export const formatMonthShort = (month: string, locale?: string): string => formatMonthOf(month, { month: "short" }, locale);

/** `2026-10` → `Oct 2026`. */
export const formatMonthYear = (month: string, locale?: string): string => formatMonthOf(month, { month: "short", year: "numeric" }, locale);

/**
 * The untried share as Insights says it, rounded like the Home tile; null without a color polish to
 * count. The API counts color polishes and toppers here, unlike the totals per status (every row).
 */
export function untriedLine({ untried }: Pick<CollectionStatsResponse, "untried">): string | null {
  const percent = sharePercent(untried.untried, untried.owned);
  if (percent === null) return null;
  return `${untried.untried} of ${untried.owned} color ${untried.owned === 1 ? "polish" : "polishes"} untried (${percent}%)`;
}

/** Nothing bought yet (no owned, destash or archived rows): one empty state instead of five. */
export function nothingBought(stats: CollectionStatsResponse): boolean {
  const { owned, destash, archived } = stats.totals.byStatus;
  return owned + destash + archived === 0;
}
