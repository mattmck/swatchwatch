"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { Dices, X } from "lucide-react";
import { canBePicked, pileDroppedText, polishCount, type Pile } from "swatchwatch-shared";
import { PolishSwatch } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import { rememberTicks } from "@/hooks/use-list-selection";
import { detailHref, DEFAULT_RETURN_TO } from "@/lib/detail-href";
import { selectionListKey } from "@/lib/list-selections";
import { cn } from "@/lib/utils";

interface PileStripProps {
  pile: Pile;
  /** The rest of the collection fills up the looks; only offered while `canUseRest`. */
  rest: boolean;
  canUseRest: boolean;
  onRestChange: (rest: boolean) => void;
  onRemove: (polishId: string) => void;
  onClear: () => void;
  onPick: () => void;
  returnTo: string;
  className?: string;
}

/** My Collection with these polishes ticked, to take others. */
export function ChangePileLink({ pile, children }: { pile: Pile; children: string }) {
  return (
    <Button asChild size="sm" variant="outline">
      <Link
        href={DEFAULT_RETURN_TO}
        onClick={() => rememberTicks(selectionListKey(["owned"]), pile.polishes.map((polish) => polish.id))}
      >
        {children}
      </Link>
    </Button>
  );
}

/**
 * The bottles the looks are made from (#1130), above everything else on the page. They scroll sideways in
 * their own strip, never the page; on a wide screen they all show.
 */
export function PileStrip({ pile, rest, canUseRest, onRestChange, onRemove, onClear, onPick, returnTo, className }: PileStripProps) {
  const { polishes } = pile;
  const listRef = useRef<HTMLUListElement>(null);
  /** The place in the strip whose button was pressed: the one that comes to stand there gets the focus. */
  const removedAt = useRef<number | null>(null);
  useEffect(() => {
    if (removedAt.current === null) return;
    const buttons = listRef.current?.querySelectorAll("button");
    buttons?.[Math.min(removedAt.current, buttons.length - 1)]?.focus();
    removedAt.current = null;
  }, [polishes]);

  return (
    <section aria-labelledby="pile-heading" data-testid="pile-strip" className={cn("min-w-0 space-y-3 rounded-2xl border bg-card p-4", className)}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id="pile-heading" className="heading-section">
          Your pile <span className="text-sm font-normal text-muted-foreground tabular-nums">{polishCount(polishes.length)}</span>
        </h2>
        <Button type="button" size="sm" variant="ghost" onClick={onClear}>
          Clear pile
        </Button>
      </div>
      {pileDroppedText(pile).map((text) => (
        <p key={text} className="text-sm">
          {text}
        </p>
      ))}
      {polishes.length > 0 && (
        <ul ref={listRef} className="relative -mx-4 flex gap-2 overflow-x-auto px-4 py-1 lg:mx-0 lg:flex-wrap lg:overflow-visible lg:px-0">
          {polishes.map((polish, index) => (
            <li key={polish.id} className="flex w-52 shrink-0 items-center gap-2 rounded-xl border bg-background py-1 pl-2 pr-1">
              <PolishSwatch polish={polish} size="sm" />
              <Link
                href={detailHref(polish.id, returnTo)}
                className="group flex min-w-0 flex-1 flex-col justify-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
              >
                <span className="truncate text-sm font-semibold underline decoration-foreground/30 underline-offset-4 group-hover:decoration-foreground">
                  {polish.name}
                </span>
                <span className="truncate text-xs text-muted-foreground">{polish.brand}</span>
              </Link>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Take ${polish.brand} ${polish.name} out of the pile`}
                title="Take out of the pile"
                onClick={() => {
                  removedAt.current = index;
                  onRemove(polish.id);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {polishes.length > 1 && polishes.some(canBePicked) && (
          <Button type="button" size="sm" variant="outline" onClick={onPick}>
            <Dices aria-hidden="true" />
            Just pick one
          </Button>
        )}
        {polishes.length > 0 && <ChangePileLink pile={pile}>Change pile</ChangePileLink>}
        {canUseRest && (
          <Button type="button" size="sm" variant="outline" className="max-w-full" onClick={() => onRestChange(!rest)}>
            {rest ? "Only use this pile" : "Add ideas from the rest of my collection"}
          </Button>
        )}
      </div>
      {canUseRest && rest && (
        <p className="text-sm text-muted-foreground">
          Each look is made around a polish from your pile and filled in from the rest of your collection. A swap of yours can change that.
        </p>
      )}
    </section>
  );
}
