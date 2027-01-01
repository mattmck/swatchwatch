"use client";

import { useEffect, useState } from "react";
import {
  TREND_REVIEW_MONTHS,
  areSeasonsStale,
  lastSeasonReview,
  trendStopHex,
  writtenTrendSets,
  type Hemisphere,
  type TrendSet,
} from "swatchwatch-shared";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { ColorDot } from "@/components/color-dot";
import { Button } from "@/components/ui/button";
import { useToday } from "@/hooks/use-today-iso";
import { getComputedTrendSets } from "@/lib/api";
import { formatTrendDay, formatTrendWindow } from "@/lib/admin-trends";

const HEMISPHERES: { side: Hemisphere; title: string }[] = [
  { side: "north", title: "Northern hemisphere" },
  { side: "south", title: "Southern hemisphere" },
];

/**
 * What "Trending now" in Looks shows today (#999). Read-only: the written sets change by a pull
 * request (`packages/shared/src/looks/trends/editorial.ts`), the computed ones with the catalog.
 */
export function TrendsTab() {
  const { today } = useToday();
  const [attempt, setAttempt] = useState(0);
  const [computed, setComputed] = useState<{ attempt: number; sets: TrendSet[] | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    getComputedTrendSets({ admin: true }).then(
      (sets) => !cancelled && setComputed({ attempt, sets }),
      () => !cancelled && setComputed({ attempt, sets: null })
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const answer = computed?.attempt === attempt ? computed : null;
  const reviewed = lastSeasonReview();

  return (
    <section aria-labelledby="trends-heading" className="space-y-6">
      <div>
        <h2 id="trends-heading" className="heading-section">
          Trends
        </h2>
        <p className="text-sm text-muted-foreground">
          The sets &ldquo;Trending now&rdquo; in Looks shows today. The seasons were last reviewed on{" "}
          {reviewed ? formatTrendDay(reviewed) : "no known day"}. They change by a pull request; nothing can be edited here.
        </p>
      </div>

      {areSeasonsStale(today) && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          <p>
            <span className="font-semibold">The seasonal sets are out of date.</span> Nobody has reviewed them for more than{" "}
            {TREND_REVIEW_MONTHS} months, so Looks hides them and shows only holidays and new arrivals. Review them in{" "}
            <code className="break-all">packages/shared/src/looks/trends/editorial.ts</code>.
          </p>
        </div>
      )}

      {HEMISPHERES.map(({ side, title }) => (
        <TrendList key={side} title={title} sets={writtenTrendSets(today, side)} empty="No written set is current here today." />
      ))}

      {answer?.sets ? (
        <TrendList
          title="From new arrivals, for your own account"
          sets={answer.sets}
          empty="None: the catalog has too few new polishes, or they are like the ones before."
        />
      ) : (
        <div className="space-y-2">
          <h3 className="font-semibold">From new arrivals, for your own account</h3>
          {answer ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
              Couldn&apos;t load the computed sets.
              <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                <RefreshCw className="size-3.5" aria-hidden />
                Try again
              </Button>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              Loading…
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function TrendList({ title, sets, empty }: { title: string; sets: readonly TrendSet[]; empty: string }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">{title}</h3>
      {sets.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul aria-label={title} className="divide-y divide-border/60 rounded-2xl border bg-card">
          {sets.map((set) => (
            <li key={set.id} className="space-y-1.5 p-4 text-sm">
              <p className="text-base font-semibold">{set.title}</p>
              <p className="text-muted-foreground">{set.whyNow}</p>
              <ul aria-label={`Colors of ${set.title}`} className="flex flex-wrap gap-x-3 gap-y-1">
                {set.stops.map((stop) => (
                  <li key={stop.name} className="flex items-center gap-1.5">
                    <ColorDot hex={trendStopHex(stop)} size="sm" />
                    {stop.name}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                {set.source === "computed" ? "Computed" : set.kind === "holiday" ? "Written, holiday" : "Written, season"}
                {set.window && ` · ${formatTrendWindow(set.window)}${set.kind === "season" ? " (northern dates)" : ""}`}
                {` · ${set.source === "computed" ? "computed" : "reviewed"} ${formatTrendDay(set.reviewedOn)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
