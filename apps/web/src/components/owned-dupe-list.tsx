"use client";

import Link from "next/link";
import { resolveShownOwnFinishes, type PolishDupe, type PolishDupesResponse } from "swatchwatch-shared";
import { useTwoColors } from "@/lib/use-two-colors";
import { PolishTip } from "@/components/polish-tip";
import { useReferenceData } from "@/hooks/use-reference-data";
import { FINISH_COMPATIBILITY_LABELS, dupeHref } from "@/lib/dupes";
import { resolveFinishLabel } from "@/lib/finish-options";

interface OwnedDupeListProps {
  /** The polish they are compared with, painted beside each of them. */
  target: PolishDupesResponse["target"];
  dupes: readonly PolishDupe[];
  /** What the list is, for a screen reader. */
  label: string;
  returnTo?: string;
  onOpen?: () => void;
}

/** Polishes the user owns that are a dupe of `target` or similar to it, each with both colors side by side. */
export function OwnedDupeList({ target, dupes, label, returnTo, onOpen }: OwnedDupeListProps) {
  const colorsOf = useTwoColors();
  const { finishTypes } = useReferenceData();
  return (
    <ul className="space-y-2" aria-label={label}>
      {dupes.map((dupe) => {
        const finishes = resolveShownOwnFinishes(dupe).map((finish) => resolveFinishLabel(finish, finishTypes)).join(", ");
        return (
          <li key={dupe.shadeId}>
            <Link
              href={dupeHref(dupe, returnTo)}
              onClick={onOpen}
              className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <span className="flex shrink-0 items-center" aria-hidden>
                <PolishTip hex={target.displayHex} finishes={target.finishes} size="lg" colors={colorsOf({ vendorHex: target.displayHex, extraColors: target.extraColors })} />
                <PolishTip hex={dupe.displayHex} finishes={dupe.finishes} size="lg" className="ml-1" colors={colorsOf({ vendorHex: dupe.displayHex, extraColors: dupe.extraColors })} />
              </span>
              {/* Never cut short: the name is how the user knows which bottle it is. */}
              <span className="min-w-0 flex-1 break-words">
                <span className="block font-medium">{dupe.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {dupe.brand}
                  {finishes ? ` · ${finishes}` : ""}
                  {" · "}
                  {FINISH_COMPATIBILITY_LABELS[dupe.finishCompatibility]}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
