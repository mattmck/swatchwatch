/**
 * What the stats panels of both apps make of `GET /api/stats/collection` (#271, #1088): the web's dashboard and the Expo
 * app's Insights. Money is shown one currency group at a time and never summed or converted (D6). `locale` is
 * left out for the device's own.
 */
import { formatPrice } from "../money/price-text";
import { resolveDisplayHex } from "../types/polish";
import type { CollectionStatsResponse, CostPerWearCurrency, CurrencySpend } from "../types/stats";

/** Stable key for a currency group; `null` (no currency recorded) becomes `""`. */
export function currencyKey(currency: string | null): string {
  return currency ?? "";
}

/** Label for a currency group in controls and captions. */
export function currencyLabel(currency: string | null): string {
  return currency ?? "No currency";
}

/** Money in one currency, e.g. `$12.50`; prices without a currency print as plain `12.50`. */
export function formatMoney(amount: number, currency: string | null, locale?: string): string {
  return formatPrice(amount, currency, locale) ?? "—";
}

/**
 * Currency groups across the spend and cost-per-wear sections, in API order (spend first),
 * without duplicates. Every money panel shows one currency at a time.
 */
export function statsCurrencies(stats: CollectionStatsResponse): Array<string | null> {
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

/**
 * Bar length as a percentage of the largest value, exactly in proportion. With `minPercent` a value that is not
 * zero is never drawn shorter, for a narrow screen; zero stays zero.
 */
export function barPercent(value: number, max: number, minPercent = 0): number {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(100, Math.max(minPercent, (value / max) * 100));
}

/** Whole-number share, e.g. 2 of 3 → 67; null when the total is 0. */
export function sharePercent(part: number, total: number): number | null {
  if (!(total > 0)) return null;
  return Math.round((part / total) * 100);
}

/** `1 polish`, `3 polishes`. */
export function polishCount(count: number, locale?: string): string {
  return `${count.toLocaleString(locale)} ${count === 1 ? "polish" : "polishes"}`;
}

/** `2026-10` → "Oct", or "October 2026" with `{ month: "long", year: "numeric" }`; anything else is returned as is. */
export function formatMonthOf(month: string, style: Pick<Intl.DateTimeFormatOptions, "month" | "year"> = { month: "short" }, locale?: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month;
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(locale, { ...style, timeZone: "UTC" });
}

/** ISO timestamp → `Oct 10, 2026` (UTC, since wear dates are stored as midnight UTC). */
export function formatWornDate(iso: string | null, locale?: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(locale, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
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
