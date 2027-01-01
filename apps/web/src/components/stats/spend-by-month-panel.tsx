import type { CollectionStatsResponse } from "swatchwatch-shared";
import {
  barPercent,
  countPolishes,
  currencyLabel,
  findSpend,
  formatMoney,
  formatMonthLong,
  formatMonthShort,
  labelledMonths,
} from "@/lib/collection-stats";
import { cn } from "@/lib/utils";
import { StatsEmpty, StatsPanel, StatsTable } from "./stats-panel";

/** Without a purchase date the API counts a polish in the month it was added to the collection. */
function estimatedNote(estimated: number, total: number): string {
  if (estimated === total) return "Each polish counts in the month you added it to SwatchWatch, whenever you bought it.";
  return `${countPolishes(estimated)} ${estimated === 1 ? "counts" : "count"} in the month you added ${
    estimated === 1 ? "it" : "them"
  } to SwatchWatch, because no purchase date is known.`;
}

/**
 * Spend per month over the last 12 months in one currency. Each month is one column that holds its
 * bar, the printed amount above it and its name below, so none of them can drift from the others.
 * Shown once there is a price.
 */
export function SpendByMonthPanel({
  stats,
  currency,
}: {
  stats: CollectionStatsResponse | null;
  currency: string;
}) {
  const group = stats ? findSpend(stats, currency) : undefined;
  const months = group?.byMonth ?? [];
  const windowTotal = months.reduce((sum, m) => sum + Math.round(m.total * 100), 0) / 100;
  const estimated = months.reduce((sum, m) => sum + m.estimatedDateCount, 0);
  const max = months.reduce((top, m) => Math.max(top, m.total), 0);
  const labelled = labelledMonths(months);
  const label = group ? currencyLabel(group.currency) : null;
  const hasMonthly = months.some((m) => m.itemCount > 0);

  return (
    <StatsPanel
      title="Spend by month"
      description={label ? `Last 12 months, ${label}` : "Your polish spending over the last year"}
      loading={!stats}
    >
      {group && !hasMonthly && (
        <StatsEmpty message="Nothing with a price was bought or added in the last 12 months. Older spending is in Spend by brand." />
      )}
      {group && hasMonthly && (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            <span className="text-2xl font-bold text-foreground font-stretch-expanded">{formatMoney(windowTotal, group.currency)}</span>{" "}
            in the last 12 months
          </p>
          <ol role="list" aria-label={`Spend by month, ${label}`} className="grid grid-cols-12 pt-5">
            {months.map((m, i) => {
              const value = formatMoney(m.total, group.currency);
              const summary = `${formatMonthLong(m.month)}: ${value}, ${countPolishes(m.itemCount)}`;
              return (
                <li key={m.month} className="min-w-0" title={summary}>
                  <span className="sr-only">{summary}</span>
                  <span aria-hidden className="flex h-36 items-end justify-center border-b border-border px-px">
                    <span
                      data-testid="bar"
                      className={cn("relative w-full max-w-6 rounded-t-[4px] bg-foreground/70", m.total > 0 && "min-h-0.5")}
                      style={{ height: `${barPercent(m.total, max)}%` }}
                    >
                      {labelled.has(m.month) && (
                        <span
                          data-testid="amount"
                          className={cn(
                            "absolute bottom-full mb-1 whitespace-nowrap text-[11px] tabular-nums text-muted-foreground",
                            // The outer columns print inwards, so a large amount stays in the card.
                            i === 0 ? "left-0" : i === months.length - 1 ? "right-0" : "left-1/2 -translate-x-1/2"
                          )}
                        >
                          {value}
                        </span>
                      )}
                    </span>
                  </span>
                  <span
                    aria-hidden
                    data-testid="month-name"
                    className={cn(
                      "mt-1 flex justify-center whitespace-nowrap text-[11px] text-muted-foreground",
                      // Every second name on a phone, the latest month's included; the column keeps its place.
                      (months.length - 1 - i) % 2 === 1 && "max-sm:invisible"
                    )}
                  >
                    {formatMonthShort(m.month)}
                  </span>
                </li>
              );
            })}
          </ol>
          {estimated > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {estimatedNote(estimated, months.reduce((sum, m) => sum + m.itemCount, 0))}
            </p>
          )}
          <StatsTable
            caption={`Spend by month, ${label}`}
            columns={["Month", "Spend", "Polishes"]}
            rows={months.map((m) => [formatMonthLong(m.month), formatMoney(m.total, group.currency), m.itemCount])}
          />
        </>
      )}
    </StatsPanel>
  );
}
