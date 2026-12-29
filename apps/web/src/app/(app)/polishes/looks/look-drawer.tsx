"use client";

import { useEffect, useRef } from "react";
import { Repeat } from "lucide-react";
import { PolishSwatch } from "@/components/polish-tip";
import type { Polish } from "swatchwatch-shared";
import { BuyFromBrandLink } from "@/components/buy-from-brand-link";
import { LookHand } from "@/components/look-hand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Look, LookTemplate, Vibe } from "@/lib/looks";
import { shopCandidatesForStep } from "@/lib/looks";
import { applicationOrder, finishNotes, type ApplicationStep, type FinishNote } from "@/lib/looks-detail";
import { EstimatedColorNote, LookColorSearchLink, PolishLink } from "./look-card";
import { TryAgainButton } from "./notice";

interface LookDrawerProps {
  look: Look | null;
  vibe: Vibe;
  /** The templates the look was built from; the built-in ones when omitted. */
  templates?: readonly LookTemplate[];
  /** Catalog rows loaded so far, the pool for "to buy" substitutions. */
  catalogPool: readonly Polish[];
  /** Where the catalog rows for this look's colors stand. */
  catalogStatus: "loading" | "ready" | "failed";
  onRetryCatalog: () => void;
  /** `returnTo` for polish detail links (this page with its vibe, seed and swaps). */
  returnTo: string;
  onOpenChange: (open: boolean) => void;
  /** Swap the polish of the step at `stepIndex` (a look can have two accents). */
  onSwap: (stepIndex: number, polish: Polish) => void;
  /** `/polishes/search` seeded with the look's palette (#386). */
  colorSearchHref: string | null;
  onColorSearch: () => void;
  /** Only the polishes of a pile were looked at (#1130). */
  pileOnly?: boolean;
}

/** "How to apply it" and the finish notes, for a recommended look and a saved one. */
export function LookInstructions({ order, notes }: { order: readonly ApplicationStep[]; notes: readonly FinishNote[] }) {
  return (
    <>
      <section aria-labelledby="look-order">
        <h3 id="look-order" className="mb-2 text-sm font-semibold">
          How to apply it
        </h3>
        <ol className="list-decimal space-y-1.5 pl-5 text-sm">
          {order.map((step, index) => (
            <li key={`${step.kind}-${index}`}>
              <span className="font-medium">{step.title}.</span> {step.text}
            </li>
          ))}
        </ol>
      </section>
      {notes.length > 0 && (
        <section aria-labelledby="look-finishes">
          <h3 id="look-finishes" className="mb-2 text-sm font-semibold">
            Finish notes
          </h3>
          <ul className="space-y-1.5 text-sm">
            {notes.map((note) => (
              <li key={note.finish}>
                <span className="font-medium capitalize">{note.finish}:</span> {note.note}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/**
 * A look in detail: application order, finish notes and, per step, substitutions (the next owned
 * polishes to swap in, and catalog shades to buy). Opens from a look card's Details button.
 */
export function LookDrawer({
  look,
  vibe,
  templates,
  catalogPool,
  catalogStatus,
  onRetryCatalog,
  returnTo,
  onOpenChange,
  onSwap,
  colorSearchHref,
  onColorSearch,
  pileOnly = false,
}: LookDrawerProps) {
  // A swap takes the tapped button away: focus moves to that step's heading, which names the new polish.
  const swappedStep = useRef<number | null>(null);
  const headings = useRef<(HTMLParagraphElement | null)[]>([]);
  useEffect(() => {
    if (swappedStep.current === null) return;
    headings.current[swappedStep.current]?.focus();
    swappedStep.current = null;
  }, [look]);
  return (
    <Dialog open={look !== null} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{look?.name ?? "Look"}</DialogTitle>
          <DialogDescription>{look ? `${look.description} · ${look.minutes} min` : ""}</DialogDescription>
        </DialogHeader>
        {look && (
          <div className="space-y-6">
            <div className="space-y-1">
              <LookHand steps={look.steps} size="md" />
              {colorSearchHref && (
                <div className="-ml-2.5">
                  <LookColorSearchLink href={colorSearchHref} onClick={onColorSearch} />
                </div>
              )}
            </div>

            <LookInstructions order={applicationOrder(look)} notes={finishNotes(look)} />

            <section aria-labelledby="look-subs" className="space-y-3">
              <h3 id="look-subs" className="text-sm font-semibold">
                Other polishes that work
              </h3>
              {catalogStatus === "failed" && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>Couldn&apos;t load polishes to buy. The ones you own are below.</span>
                  <TryAgainButton onClick={onRetryCatalog} />
                </div>
              )}
              {look.steps.map((step, index) => {
                const shop = shopCandidatesForStep(look, index, catalogPool, vibe, templates);
                const mine = step.alternatives.filter((alt) => alt.status === "owned");
                // The recommended polish of a swapped step, when it is one to buy.
                const undo = step.alternatives.filter((alt) => alt.status !== "owned");
                return (
                  <div key={`${step.role}-${index}`}>
                    <p
                      ref={(node) => {
                        headings.current[index] = node;
                      }}
                      tabIndex={-1}
                      className="rounded-sm text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    >
                      <span className="font-medium">{step.label}</span>
                      {step.polish && <span className="text-muted-foreground"> · now {step.polish.name}</span>}
                    </p>
                    {mine.length + undo.length + shop.length === 0 ? (
                      <p className="py-1.5 text-sm text-muted-foreground">
                        {catalogStatus === "loading"
                          ? "Looking for more…"
                          : pileOnly
                            ? "Nothing else in your pile comes this close."
                            : catalogStatus === "failed" || vibe.ownedOnly
                            ? "You own nothing else this close."
                            : "Nothing else comes this close."}
                      </p>
                    ) : (
                      <ul>
                        {[...undo, ...mine].map((alt) => (
                          <li key={alt.id} className="flex items-center gap-2 py-1">
                            <PolishSwatch polish={alt} size="sm" />
                            <span className="min-w-0 flex-1 text-sm">
                              <span className="block truncate">{alt.name}</span>
                              <span className="block truncate text-xs text-muted-foreground">
                                {alt.brand} · {alt.status === "owned" ? "you own it" : "to buy"}
                              </span>
                              <EstimatedColorNote polish={alt} />
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              aria-label={`Use ${alt.name} for ${step.label}`}
                              onClick={() => {
                                swappedStep.current = index;
                                onSwap(index, alt);
                              }}
                            >
                              <Repeat className="size-3.5" aria-hidden />
                              Use
                            </Button>
                          </li>
                        ))}
                        {shop.map((row) => (
                          <li key={row.id} className="flex items-center gap-2 py-1">
                            <PolishSwatch polish={row} size="sm" />
                            <div className="min-w-0 flex-1">
                              <PolishLink polish={row} returnTo={returnTo} />
                            </div>
                            {row.buyUrl ? (
                              <BuyFromBrandLink url={row.buyUrl} brand={row.brand} name={row.name} variant="button" />
                            ) : (
                              <span className="text-xs text-muted-foreground">To buy</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
