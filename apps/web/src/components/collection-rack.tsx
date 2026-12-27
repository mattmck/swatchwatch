"use client";

import { useMemo } from "react";
import Link from "next/link";
import { COLOR_FAMILIES, COLOR_FAMILY_LABELS, COLOR_FAMILY_SWATCH_HEX, type ColorFamily, type OwnedSummaryStats } from "swatchwatch-shared";
import { PolishTip } from "@/components/polish-tip";
import { useMediaQuery } from "@/hooks/use-media-query";
import { rackOf } from "@/lib/polish-paint";
import { cn } from "@/lib/utils";

/** One line of them, so the chart leaves room for what to do next. */
const FAMILIES_ON_PHONE = 3;

/**
 * Rows of the chart, and the most tips it shows, so a tip never gets too small to be one. Fewer than
 * about a dozen polishes make no chart: the dashboard shows those one by one, with their names.
 */
function rackShape(count: number, wide: boolean): { rows: number; limit: number } {
  if (count <= 45) return { rows: wide ? 2 : 3, limit: 45 };
  return wide ? { rows: 5, limit: 250 } : { rows: 6, limit: 120 };
}

const RACK_CLASS = "grid grid-flow-col auto-cols-[minmax(0,4rem)] gap-x-[3px] gap-y-1.5";

/** The user's own polishes as a color chart, light to dark down each column, and their color families as links. */
export function CollectionRack({ owned: { colors, families } }: { owned: OwnedSummaryStats }) {
  const wide = useMediaQuery("(min-width: 1024px)");
  const { rows, limit } = rackShape(colors.length, wide);
  const tips = useMemo(() => rackOf(colors, rows, limit), [colors, rows, limit]);
  const largest = useMemo(
    () => new Set([...families].sort((a, b) => b.count - a.count).slice(0, FAMILIES_ON_PHONE).map(({ family }) => family)),
    [families]
  );
  // Counted from the tips' own colors: the links below also count toppers, which have no tip here.
  const spoken = useMemo(
    () =>
      COLOR_FAMILIES.map((family) => ({ family, count: colors.filter((color) => color.family === family).length }))
        .filter(({ count }) => count > 0)
        .map(({ family, count }) => `${count} ${COLOR_FAMILY_LABELS[family].toLowerCase()}`)
        .join(", "),
    [colors]
  );
  if (tips.length === 0) return null;

  return (
    <section aria-label="Your colors" className="space-y-3">
      <div
        role="img"
        aria-label={`${colors.length.toLocaleString()} polishes by color: ${spoken}`}
        className={cn("polish-rack", RACK_CLASS)}
        style={{ gridTemplateRows: `repeat(${rows}, auto)` }}
      >
        {tips.map((tip, index) => (
          <PolishTip key={index} hex={tip.hex} paint={tip.paint} estimated={tip.estimated} size="fill" />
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
