"use client";

import { useEffect, useState } from "react";
import { BOTTLE_SURFACES, type BottleCameraView, type BottleSurface } from "swatchwatch-shared";
import { ToggleChip } from "@/components/toggle-chip";
import { Button } from "@/components/ui/button";
import { surfaceChipStatus } from "@/lib/bottle-rapid-add";

const SURFACE_LABEL: Record<BottleSurface, string> = {
  front: "Front",
  bottom: "Bottom",
  glass: "Glass",
  box: "Box",
};

export interface BottlePromptPanelProps {
  /** What to photograph now; `null` once the server asked for nothing more, or while it reads the last photos. */
  view: BottleCameraView | null;
  /** Photos taken are still being read (the next side is asked for meanwhile). */
  reading?: boolean;
  /** Shown in place of an ask while something else is going on: the match is looked up, a scan is brought back. */
  busyText?: string | null;
  captured: readonly BottleSurface[];
  skipped: readonly BottleSurface[];
  /** No photo, barcode or hint to match on, so Find match is off. */
  nothingToCheck?: boolean;
  /** A skip or a check is in flight. A photo still being read does not count. */
  disabled: boolean;
  onSelectSurface: (surface: BottleSurface) => void;
  onSkip: () => void;
}

/** A new side cannot be skipped this long: longer than a double tap (#853). */
const SKIP_SETTLE_MS = 500;

/** The guided bottle sequence's prompt: the current surface, its hint, step n of m, surface chips and "Can't see it". */
export function BottlePromptPanel({
  view,
  reading = false,
  busyText = null,
  captured,
  skipped,
  nothingToCheck = false,
  disabled,
  onSelectSurface,
  onSkip,
}: BottlePromptPanelProps) {
  // The next side's button takes the place of the last one's, where a second tap still lands.
  const surface = view?.surface ?? null;
  const [settled, setSettled] = useState<BottleSurface | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(surface), SKIP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [surface]);
  return (
    <div className="rounded-lg border border-border/60 bg-muted/40 p-2.5 md:p-3" aria-live="polite">
      {busyText ? (
        <p className="font-medium">{busyText}</p>
      ) : view ? (
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <p className="min-w-0 font-medium leading-snug">
              {view.prompt}
              {view.optional && <span className="ml-1 text-sm text-muted-foreground">(optional)</span>}
            </p>
            <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={onSkip} disabled={disabled || settled !== surface}>
              Can&apos;t see it
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Step {view.step} of {view.total}
            {view.hint && ` · ${view.hint}`}
          </p>
        </div>
      ) : reading ? (
        <p className="font-medium">Got the photos. Reading them now, this takes a few seconds…</p>
      ) : nothingToCheck ? (
        <p className="font-medium">No photos yet. Pick a side below to take one, or tap Start over.</p>
      ) : (
        <p className="font-medium">That&apos;s everything we need. Tap Find match, or pick a surface for another photo.</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Photograph a surface">
        {BOTTLE_SURFACES.map((surface) => {
          const status = surfaceChipStatus(surface, captured, skipped);
          return (
            <ToggleChip
              key={surface}
              pressed={view?.surface === surface}
              onPressedChange={() => onSelectSurface(surface)}
              className="h-7 px-2.5 py-1 text-xs"
            >
              {SURFACE_LABEL[surface]}
              {status === "captured" && <span aria-label="photographed">✓</span>}
              {status === "skipped" && <span className="opacity-70">skipped</span>}
            </ToggleChip>
          );
        })}
      </div>
    </div>
  );
}
