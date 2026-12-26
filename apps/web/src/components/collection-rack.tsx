"use client";

import { useMemo } from "react";
import Link from "next/link";
import { COLOR_FAMILY_LABELS, COLOR_FAMILY_SWATCH_HEX, type ColorFamily, type Polish } from "swatchwatch-shared";
import { PolishTip } from "@/components/polish-tip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { familyCounts, rackOf } from "@/lib/polish-paint";
import { cn } from "@/lib/utils";

const FAMILIES_ON_PHONE = 6;

/** Rows of the chart, and the most tips it shows, so a tip never gets too small to be one. */
function rackShape(count: number, wide: boolean): { rows: number; limit: number } {
  if (count <= 10) return { rows: 1, limit: 10 };
  if (count <= 45) return { rows: 3, limit: 45 };
  return wide ? { rows: 5, limit: 250 } : { rows: 6, limit: 120 };
}

const RACK_CLASS = "grid grid-flow-col auto-cols-[minmax(0,4rem)] gap-x-[3px] gap-y-1.5";

/** The user's own polishes as a color chart, light to dark down each column, and their color families as links. */
export function CollectionRack({ polishes }: { polishes: readonly Polish[] }) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const { rows, limit } = rackShape(polishes.length, wide);
  const tips = useMemo(() => rackOf(polishes, rows, limit), [polishes, rows, limit]);
  const families = useMemo(() => familyCounts(polishes), [polishes]);
  const largest = useMemo(
    () => new Set([...families].sort((a, b) => b.count - a.count).slice(0, FAMILIES_ON_PHONE).map(({ family }) => family)),
    [families]
  );
  if (tips.length === 0) return null;

  return (
    <section aria-label="Your colors" className="space-y-3">
      <div aria-hidden="true" className={cn(RACK_CLASS, rows === 1 && "gap-x-3")} style={{ gridTemplateRows: `repeat(${rows}, auto)` }}>
        {tips.map((tip) => (
          <PolishTip key={tip.id} hex={tip.hex} paint={tip.paint} size="fill" />
        ))}
      </div>
      {families.length > 1 && (
        <ul className="-mx-2 flex flex-wrap">
          {families.map(({ family, count }) => (
            <li key={family} className={cn(!largest.has(family) && "max-sm:hidden")}>
              <Link
                href={`/polishes?status=owned&family=${family}`}
                className="flex min-h-9 items-center gap-1.5 rounded-lg px-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                <FamilyTip family={family} />
                {COLOR_FAMILY_LABELS[family]}
                <span className="tabular-nums text-muted-foreground">{count.toLocaleString()}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function FamilyTip({ family }: { family: ColorFamily }) {
  return <PolishTip hex={COLOR_FAMILY_SWATCH_HEX[family]} paint={family === "multichrome" ? "multichrome" : "creme"} size="xs" />;
}

/** The rack's place while the collection loads: bare tips, no color yet. */
export function CollectionRackSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-4">
      <div aria-hidden="true" className={cn(RACK_CLASS, "animate-pulse")} style={{ gridTemplateRows: "repeat(3, auto)" }}>
        {Array.from({ length: 45 }, (_, index) => (
          <span key={index} className="polish-tip block aspect-[5/7] border-0! bg-muted" />
        ))}
      </div>
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  );
}
