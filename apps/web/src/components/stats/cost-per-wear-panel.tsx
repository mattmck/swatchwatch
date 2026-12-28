import Link from "next/link";
import { isEstimatedDisplayHex, type CollectionStatsResponse, type CostPerWearEntry, type Polish } from "swatchwatch-shared";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import { COLLECTION_HREF } from "@/lib/app-nav";
import {
  countPolishes,
  currencyLabel,
  findCostPerWear,
  formatMoney,
  logManiHref,
  polishToLog,
  statsDisplayHex,
} from "@/lib/collection-stats";
import { StatsEmpty, StatsPanel } from "./stats-panel";
import { detailHref } from "@/lib/detail-href";

function CostList({
  title,
  entries,
  currency,
}: {
  title: string;
  entries: CostPerWearEntry[];
  currency: string | null;
}) {
  const colorsOf = useTwoColors();
  return (
    <section aria-label={title} className="min-w-0 flex-1">
      <h3 className="mb-1 text-sm text-muted-foreground">{title}</h3>
      <ol className="space-y-1">
        {entries.map((entry) => {
          const body = (
            <>
              <PolishTip hex={statsDisplayHex(entry)} estimated={isEstimatedDisplayHex(entry)} size="sm" colors={colorsOf({ vendorHex: statsDisplayHex(entry), extraColors: entry.extraColors })} />
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold leading-snug">{entry.name}</span>
                <span className="block break-words text-sm text-muted-foreground">
                  {entry.brand} · {formatMoney(entry.price, currency)} · {entry.wearCount} {entry.wearCount === 1 ? "wear" : "wears"}
                </span>
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums">
                {formatMoney(entry.costPerWear, currency)}
                <span className="sr-only"> per wear</span>
                <span aria-hidden className="text-xs font-normal text-muted-foreground">/wear</span>
              </span>
            </>
          );
          return (
            <li key={entry.inventoryItemId}>
              {entry.shadeId ? (
                <Link
                  href={detailHref(entry.shadeId)}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {body}
                </Link>
              ) : (
                <div className="flex items-center gap-3 py-1.5">{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Cost per wear for owned, priced, worn polishes in one currency: the lowest and the highest. */
export function CostPerWearPanel({
  stats,
  currency,
  owned,
  className,
}: {
  stats: CollectionStatsResponse | null;
  currency: string;
  owned: readonly Polish[];
  className?: string;
}) {
  const group = stats ? findCostPerWear(stats, currency) : undefined;
  const label = group ? currencyLabel(group.currency) : null;
  const waiting = group?.pricedUnwornCount ?? 0;
  const start = waiting > 0 ? polishToLog(owned, currency) : undefined;

  return (
    <StatsPanel
      title="Cost per wear"
      description={`Price divided by the manis logged with it${label ? `, ${label}` : ""}`}
      loading={!stats}
      className={className}
    >
      {stats && (!group || group.wornCount === 0) && (
        <StatsEmpty
          message={
            waiting > 0
              ? `${countPolishes(waiting)} with a price ${waiting === 1 ? "hasn't" : "haven't"} been worn yet. Log a mani to see what each wear costs.`
              : stats.costPerWear.currencies.length > 0
                ? "No color polish you own has a price in this currency."
                : "Add what you paid for a color polish you own, then log a mani with it."
          }
          action={
            waiting > 0
              ? start && { label: `Log a mani with ${start.name}`, href: logManiHref(start) }
              : { label: "Open your collection", href: COLLECTION_HREF }
          }
        />
      )}
      {group && group.wornCount > 0 && (
        <>
          <div className="flex flex-col gap-4 sm:flex-row lg:gap-10">
            <CostList title="Lowest per wear" entries={group.best} currency={group.currency} />
            {group.worst.length > 0 && (
              <CostList title="Highest per wear" entries={group.worst} currency={group.currency} />
            )}
          </div>
          {waiting > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {countPolishes(waiting)} with a price {waiting === 1 ? "hasn't" : "haven't"} been worn yet.
            </p>
          )}
        </>
      )}
    </StatsPanel>
  );
}
