"use client";

import { useMemo, type CSSProperties } from "react";
import { PolishTip } from "@/components/polish-tip";
import { useCatalogStats } from "@/hooks/use-catalog-stats";
import { catalogCountsLine } from "@/lib/catalog-counts";
import { CHART_COLUMNS, CHART_ROWS, chartCells } from "@/lib/catalog-chart";
import { cn } from "@/lib/utils";

const BARE = Array.from({ length: CHART_ROWS * CHART_COLUMNS }, () => null);
/** Every third column stays on a phone, the greys' last one among them; a tablet has two of three. */
const HIDDEN_BELOW = ["max-lg:hidden", "max-sm:hidden", ""];

/**
 * A color chart of real polishes from the catalog. The bare tips are in the page from the start, so
 * nothing moves; when the colors come, the tips are painted from the cuticle down, reds first. Without
 * the API they stay bare.
 */
export function CatalogChart({ className }: { className?: string }) {
  const stats = useCatalogStats();
  const cells = useMemo(() => (stats ? chartCells(stats.colors) : BARE), [stats]);
  const painted = cells.some(Boolean);
  const counts = stats ? catalogCountsLine(stats) : null;

  return (
    <figure className={className}>
      <div
        {...(painted
          ? { role: "img", "aria-label": "A color chart of nail polishes, from reds through every hue to pinks, then greys" }
          : { "aria-hidden": true })}
        data-painted={painted || undefined}
        className="grid grid-flow-col auto-cols-fr grid-rows-5 gap-1 gap-y-1.5 sm:gap-1.5 lg:gap-x-1 lg:gap-y-2"
      >
        {cells.map((tip, index) => {
          const column = Math.floor(index / CHART_ROWS);
          return (
            <span
              key={index}
              className={cn("polish-tip block aspect-[5/7] overflow-hidden border-0! bg-muted", HIDDEN_BELOW[column % 3])}
              style={tip ? ({ "--turn": `${column * 22}ms` } as CSSProperties) : undefined}
            >
              {tip && (
                <PolishTip
                  hex={tip.hex}
                  paint={tip.paint}
                  size="fill"
                  className="animate-in slide-in-from-top-full fill-mode-backwards duration-500 ease-out [animation-delay:var(--turn)] motion-reduce:[animation-delay:0s]"
                />
              )}
            </span>
          );
        })}
      </div>
      <figcaption className="mt-4 min-h-10 text-sm text-muted-foreground sm:min-h-5">
        {[painted && "Every color here is a real polish.", counts && `The catalog has ${counts}.`].filter(Boolean).join(" ")}
      </figcaption>
    </figure>
  );
}
