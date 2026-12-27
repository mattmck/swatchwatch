"use client";

import { useMemo, useState } from "react";
import type { HarmonyType } from "swatchwatch-shared";
import { PolishTip } from "@/components/polish-tip";
import { useCatalogStats } from "@/hooks/use-catalog-stats";
import { chartTips, colorWord, matchesFor, MIN_COLORS_FOR_MATCHES, startingTips } from "@/lib/catalog-chart";
import type { RackTip } from "@/lib/polish-paint";
import { cn } from "@/lib/utils";

const CHOICES = 10;

const GROUPS: ReadonlyArray<{ harmony: HarmonyType; title: string; perTarget: number }> = [
  { harmony: "analogous", title: "Its neighbors", perTarget: 2 },
  { harmony: "complementary", title: "Its opposites", perTarget: 4 },
  { harmony: "triadic", title: "A set of three", perTarget: 2 },
];

/**
 * "Which colors go together", tried on real polishes from the catalog: pick one, see the ones closest
 * to its harmonies. The same rules as in the app. Left out when the catalog is too small to have a good answer.
 */
export function MarketingColorShowcase() {
  const stats = useCatalogStats();
  const tips = useMemo(() => (stats ? chartTips(stats.colors) : []), [stats]);
  const [chosen, setChosen] = useState(0);
  if (stats !== undefined && tips.length < MIN_COLORS_FOR_MATCHES) return null;

  const choices = tips.length > 0 ? startingTips(tips, CHOICES) : [];
  const from = choices[chosen];

  return (
    <section aria-labelledby="goes-together" className="border-t">
      <div className="mx-auto grid max-w-[100rem] gap-10 px-5 py-14 sm:px-6 sm:py-20 lg:grid-cols-2 lg:gap-20">
        <div>
          <h2 id="goes-together" className="heading-page">
            See which colors go together
          </h2>
          <p className="mt-3 max-w-prose text-muted-foreground">
            SwatchWatch compares colors the way your eyes do. Pick a polish to see which others go with it.
          </p>
          <div role="group" aria-label="Pick a polish" className="mt-6 grid max-w-md grid-cols-5 gap-x-2 gap-y-3">
            {Array.from({ length: CHOICES }, (_, index) => {
              const tip = choices[index];
              if (!tip) return <BareTip key={index} className="m-1.5" />;
              return (
                <button
                  key={index}
                  type="button"
                  aria-pressed={index === chosen}
                  aria-label={`${colorWord(tip.hex)}, ${tip.hex}`}
                  onClick={() => setChosen(index)}
                  className={cn(
                    "cursor-pointer rounded-xl p-1.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                    index === chosen && "bg-accent ring-2 ring-primary hover:bg-accent",
                  )}
                >
                  <PolishTip hex={tip.hex} paint={tip.paint} size="fill" />
                </button>
              );
            })}
          </div>
        </div>

        <div aria-live="polite" className="grid grid-cols-[2fr_5fr] items-start gap-6 sm:grid-cols-[10rem_20rem] sm:gap-10 lg:justify-end">
          {from ? (
            <PolishTip key={from.hex} hex={from.hex} paint={from.paint} size="fill" className="animate-paint" label={`Your pick: ${colorWord(from.hex)}`} />
          ) : (
            <BareTip />
          )}
          <dl className="space-y-5 sm:space-y-6">
            {GROUPS.map(({ harmony, title, perTarget }) => (
              <div key={harmony}>
                <dt className="font-medium">{title}</dt>
                <dd className="mt-2">
                  <MatchRow tips={from ? matchesFor(from, harmony, tips, perTarget) : null} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

function MatchRow({ tips }: { tips: RackTip[] | null }) {
  const words = tips && [...new Set(tips.map((tip) => colorWord(tip.hex)))].join(", ");
  return (
    <div className="grid grid-cols-4 gap-2 sm:gap-3">
      {words && <span className="sr-only">{words}</span>}
      {tips
        ? tips.map((tip) => <PolishTip key={tip.hex} hex={tip.hex} paint={tip.paint} size="fill" />)
        : Array.from({ length: 4 }, (_, index) => <BareTip key={index} />)}
    </div>
  );
}

function BareTip({ className }: { className?: string }) {
  return <span aria-hidden="true" className={cn("polish-tip block aspect-[5/7] border-0! bg-muted", className)} />;
}
