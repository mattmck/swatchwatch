import { CalendarHeart } from "lucide-react";
import { resolveDisplayHex, type ContrastPair } from "swatchwatch-shared";
import { LookHand } from "@/components/look-hand";
import { PolishSwatch } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import { PolishLink } from "./look-card";

/** What a small pile gets when no look puts two of its polishes together: the two that stand apart most (#1130). */
export function PilePair({
  pair,
  rest,
  returnTo,
  onWear,
}: {
  pair: ContrastPair;
  /** The rest of the collection was tried too. */
  rest: boolean;
  returnTo: string;
  onWear?: () => void;
}) {
  const [first, second] = pair.polishes;
  return (
    <article aria-labelledby="pile-pair" className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      <div>
        <h3 id="pile-pair" className="heading-section">
          These two contrast best
        </h3>
        <p className="text-sm text-muted-foreground">
          {rest
            ? "Not even the rest of your collection makes a look of several colors with your pile, so here is a pair from it that stands apart."
            : "No look puts two of your pile together, so here is a pair that stands apart."}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <LookHand
          steps={[
            { role: "base", label: "Base", hex: resolveDisplayHex(first)!, polish: first },
            { role: "accent", label: "Accent nail", hex: resolveDisplayHex(second)!, polish: second },
          ]}
        />
        <ul className="min-w-0 flex-1 basis-52 space-y-3">
          {pair.polishes.map((polish, index) => (
            <li key={polish.id} className="flex items-center gap-3">
              <PolishSwatch polish={polish} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-muted-foreground">{index === 0 ? "Most nails" : "Accent nail"}</p>
                <PolishLink polish={polish} returnTo={returnTo} />
              </div>
            </li>
          ))}
        </ul>
      </div>
      {onWear && (
        <Button type="button" onClick={onWear}>
          <CalendarHeart aria-hidden="true" />
          Wear these
        </Button>
      )}
    </article>
  );
}
