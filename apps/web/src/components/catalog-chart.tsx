"use client";

import { useMemo, type CSSProperties } from "react";
import { PolishTip } from "@/components/polish-tip";
import { useCatalogStats } from "@/hooks/use-catalog-stats";
import { catalogCountsLine } from "@/lib/catalog-counts";
import { BUILT_IN_COLORS, CHART_ROWS, chartTips, withLiveColors } from "@/lib/catalog-chart";

const BUILT_IN = chartTips(BUILT_IN_COLORS);
/** Every third column stays on a phone, the greys' last one among them; a tablet has two of three. */
const HIDDEN_BELOW = ["max-lg:hidden", "max-sm:hidden", ""];

/**
 * A color chart of real polishes. It is painted in the page itself from a built-in set, so it never
 * waits for the API; when the catalog answers, its own colors take the places of those closest to
 * them. Light sweeps over it once, reds first.
 */
export function CatalogChart({ className }: { className?: string }) {
  const stats = useCatalogStats();
  const tips = useMemo(() => (stats?.colors.length ? chartTips(withLiveColors(stats.colors)) : BUILT_IN), [stats]);
  const counts = stats ? catalogCountsLine(stats) : null;

  return (
    <figure className={className}>
      <div
        role="img"
        aria-label="A color chart of nail polishes, arranged by hue with the greys last"
        className="grid grid-flow-col auto-cols-fr grid-rows-5 gap-1 gap-y-1.5 sm:gap-1.5 lg:gap-x-1 lg:gap-y-2"
      >
        {tips.map((tip, index) => {
          const column = Math.floor(index / CHART_ROWS);
          return (
            <span key={index} className={HIDDEN_BELOW[column % 3]} style={{ "--turn": `${column * 25}ms` } as CSSProperties}>
              <PolishTip
                hex={tip.hex}
                paint={tip.paint}
                size="fill"
                className="animate-paint before:[animation-delay:var(--turn)]! after:[animation-delay:var(--turn)]! motion-reduce:before:[animation-delay:0s]! motion-reduce:after:[animation-delay:0s]!"
              />
            </span>
          );
        })}
      </div>
      <figcaption className="mt-4 min-h-10 text-sm text-muted-foreground sm:min-h-5">
        Every color here is a real polish.{counts && ` The catalog has ${counts}.`}
      </figcaption>
    </figure>
  );
}
