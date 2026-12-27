import type { CollectionStatsResponse } from "swatchwatch-shared";
import { COLLECTION_HREF } from "@/lib/app-nav";
import { barPercent, countPolishes, currencyLabel, findSpend, formatMoney } from "@/lib/collection-stats";
import { StatsEmpty, StatsPanel } from "./stats-panel";

/** All-time spend per brand in one currency (top brands + "Other"): name and amount over a bar. */
export function SpendByBrandPanel({
  stats,
  currency,
}: {
  /** null while loading. */
  stats: CollectionStatsResponse | null;
  /** `currencyKey` of the selected currency. */
  currency: string;
}) {
  const group = stats ? findSpend(stats, currency) : undefined;
  const label = group ? currencyLabel(group.currency) : null;
  const max = Math.max(0, ...(group?.byBrand ?? []).map((entry) => entry.total));

  return (
    <StatsPanel
      title="Spend by brand"
      description={label ? `All time, ${label}` : "Where your polish money goes"}
      loading={!stats}
    >
      {stats && !group && (
        <StatsEmpty
          message="None of your polishes has a price yet. Open one, choose Edit and add what you paid."
          action={{ label: "Open your collection", href: COLLECTION_HREF }}
        />
      )}
      {stats && group && (
        <>
          <p className="mb-3 text-sm text-muted-foreground">
            <span className="text-2xl font-semibold text-foreground">{formatMoney(group.total, group.currency)}</span>{" "}
            for {countPolishes(group.itemCount)}
          </p>
          <ul role="list" aria-label={`Spend by brand, ${label}`} className="space-y-3">
            {group.byBrand.map((entry) => (
              <li key={`${entry.isOther}-${entry.brand}`} className="text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {entry.isOther
                      ? `${entry.brandCount} other ${entry.brandCount === 1 ? "brand" : "brands"}`
                      : entry.brand}{" "}
                    <span className="whitespace-nowrap text-xs text-muted-foreground">
                      {countPolishes(entry.itemCount)}
                    </span>
                  </span>
                  <span className="shrink-0 font-medium tabular-nums">{formatMoney(entry.total, group.currency)}</span>
                </div>
                <div
                  aria-hidden
                  data-testid="bar"
                  className={`mt-1 h-2.5 rounded-r-[4px] ${entry.isOther ? "bg-brand-purple/45" : "bg-brand-purple"} ${
                    entry.total > 0 ? "min-w-0.5" : ""
                  }`}
                  style={{ width: `${barPercent(entry.total, max)}%` }}
                />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-muted-foreground">
            Each polish counts once, at the price you saved for it, however many bottles you have.
            {stats.totals.byStatus.destash + stats.totals.byStatus.archived > 0 &&
              " Polishes you have since destashed or archived count too."}
            {stats.spend.unpricedCount > 0 &&
              ` ${countPolishes(stats.spend.unpricedCount)} ${
                stats.spend.unpricedCount === 1 ? "has no price and isn't" : "have no price and aren't"
              } counted.`}
          </p>
        </>
      )}
    </StatsPanel>
  );
}
