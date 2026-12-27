"use client";

import { useMemo, useState } from "react";
import type { CollectionStatsResponse, Polish } from "swatchwatch-shared";
import { currencyKey, currencyLabel, currencyOptions, statsLayout } from "@/lib/collection-stats";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/empty-state";
import { RetryNotice } from "@/components/retry-notice";
import type { Refreshable } from "@/hooks/use-refreshable";
import { trackOnboardingStepClicked } from "@/lib/metrics-events";
import { GETTING_STARTED_STEPS } from "@/lib/onboarding";
import { BarChart3 } from "lucide-react";
import { useUserFeatures } from "@/lib/use-user-features";
import { cn } from "@/lib/utils";
import { SpendByBrandPanel } from "./spend-by-brand-panel";
import { SpendByMonthPanel } from "./spend-by-month-panel";
import { WornVsWaitingPanel } from "./worn-vs-waiting-panel";
import { MostWornPanel } from "./most-worn-panel";
import { CostPerWearPanel } from "./cost-per-wear-panel";
import { NextStepsCard } from "./next-steps-card";

/**
 * Dashboard "Collection stats" section (#271): the panels over the stats the dashboard loaded, with
 * one currency picker for every money panel (amounts are never combined across currencies). Panels with
 * nothing to show yet are left out, and one card says what fills them (#1017). What is on
 * screen stays there while it refreshes and when a refresh fails (#1003).
 */
export function CollectionStatsSection({
  stats: { data: stats, error, busy, refresh },
  owned,
  className,
}: {
  stats: Refreshable<CollectionStatsResponse>;
  /** The user's newest owned polishes, for the links that open the mani form. */
  owned: readonly Polish[];
  className?: string;
}) {
  const { maniLog } = useUserFeatures();
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null);

  // Nothing bought yet: one empty state instead of five empty panels.
  const nothingBought =
    stats !== null &&
    stats.totals.byStatus.owned + stats.totals.byStatus.destash + stats.totals.byStatus.archived === 0;
  const scanStep = GETTING_STARTED_STEPS.find((step) => step.id === "scan");
  const importStep = GETTING_STARTED_STEPS.find((step) => step.id === "import");

  // While it loads, every panel has its skeleton.
  const layout = stats ? statsLayout(stats, { maniLog }) : null;

  const currencies = useMemo(() => (stats ? currencyOptions(stats) : []), [stats]);
  const currency =
    selectedCurrency !== null && currencies.some((c) => currencyKey(c) === selectedCurrency)
      ? selectedCurrency
      : currencyKey(currencies[0] ?? null);

  return (
    <section aria-labelledby="collection-stats-heading" className={cn("space-y-4", className)}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="collection-stats-heading" className="text-xl font-semibold">
            Collection stats
          </h2>
          {currencies.length > 1 && (
            <p className="text-sm text-muted-foreground">
              One currency at a time: amounts in different currencies are never added together.
            </p>
          )}
        </div>
        {currencies.length > 1 && (
          <div role="group" aria-label="Currency" className="flex flex-wrap gap-2">
            {currencies.map((c) => {
              const key = currencyKey(c);
              const active = key === currency;
              return (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={active ? "default" : "outline"}
                  aria-pressed={active}
                  onClick={() => setSelectedCurrency(key)}
                >
                  {currencyLabel(c)}
                </Button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <RetryNotice
          message={
            stats
              ? `These numbers may be out of date: they couldn't be refreshed. ${error}`
              : `Your collection stats didn't load. ${error}`
          }
          onRetry={refresh}
          busy={busy}
        />
      )}

      {error && !stats ? null : nothingBought ? (
        <EmptyState
          icon={BarChart3}
          title="Stats fill in as you go"
          description={
            maniLog
              ? "Spend by brand and month, what you wear most and cost per wear appear here once you add polishes you own."
              : "Spend by brand and month appears here once you add polishes you own."
          }
          actionLabel="Scan a bottle"
          actionHref={scanStep?.href}
          onAction={() =>
            trackOnboardingStepClicked({ step: "scan", surface: "dashboard_stats_empty", ownedCount: 0 })
          }
          secondaryAction={{
            label: "Import a spreadsheet",
            href: importStep?.href,
            onClick: () =>
              trackOnboardingStepClicked({ step: "import", surface: "dashboard_stats_empty", ownedCount: 0 }),
          }}
          className="min-h-[240px] px-0 py-2"
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:*:last:odd:col-span-2">
          {(!layout || layout.spend) && (
            <>
              <SpendByBrandPanel stats={stats} currency={currency} />
              <SpendByMonthPanel stats={stats} currency={currency} />
            </>
          )}
          {/* Built from logged manis, so they come and go with the mani log (#969). */}
          {maniLog && (
            <>
              {(!layout || layout.worn) && <WornVsWaitingPanel stats={stats} />}
              {(!layout || layout.mostWorn) && <MostWornPanel stats={stats} />}
              {(!layout || layout.costPerWear) && (
                <CostPerWearPanel stats={stats} currency={currency} owned={owned} className="lg:col-span-2" />
              )}
            </>
          )}
          {stats && layout && layout.steps.length > 0 && (
            <NextStepsCard steps={layout.steps} owned={owned} currency={currency} maniLog={maniLog} hasPrices={layout.spend} />
          )}
        </div>
      )}
    </section>
  );
}
