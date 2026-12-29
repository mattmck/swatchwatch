"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Package } from "lucide-react";
import type { StoragePlaceRef } from "swatchwatch-shared";
import { PlacePickerDialog } from "@/components/storage/place-picker-dialog";
import { Button } from "@/components/ui/button";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { backSteps } from "@/lib/back-step";
import { runPlace } from "@/lib/run-place";
import { cn } from "@/lib/utils";

/** Chosen, or taken off: the line comes back at its other place on the page, and takes the focus along. */
let takesFocus = false;

/**
 * "Putting these in: Bin 3" on Rapid Add (#1117). Every bottle added from here on goes there, until it is
 * changed or the tab is closed; one the user has already stays where it is.
 */
export function RunPlaceLine({ place }: { place: StoragePlaceRef | null }) {
  const [open, setOpen] = useState(false);
  const { places, loading, failed } = useStoragePlaces();
  const lineRef = useRef<HTMLDivElement>(null);
  // Before the dialog looks for whoever opened it, which would be the nearest field: a phone's keyboard.
  useLayoutEffect(() => {
    if (!takesFocus) return;
    takesFocus = false;
    lineRef.current?.querySelector("button")?.focus({ preventScroll: true });
    // Closing the dialog goes one step back in the history, and the browser then scrolls to where the page was.
    backSteps.whenClosed(() => requestAnimationFrame(() => lineRef.current?.scrollIntoView({ block: "center" })));
  }, []);
  // Renamed or deleted since the tab was opened, here or on another device.
  useEffect(() => {
    if (!place || !places || loading || failed) return;
    const now = places.find((other) => other.id === place.id) ?? null;
    if (now?.name !== place.name) runPlace.set(now);
  }, [place, places, loading, failed]);
  return (
    <div
      ref={lineRef}
      className={cn(
        "flex items-center justify-between gap-2 rounded-lg px-3 py-1.5",
        place ? "bg-accent text-accent-foreground" : "rounded-2xl border bg-card"
      )}
      data-testid="run-place"
    >
      <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <Package className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 break-words">Putting these in: {place?.name ?? "no place"}</span>
      </p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0 text-foreground"
        aria-label={place ? "Change where new bottles go" : "Choose where new bottles go"}
        onClick={() => setOpen(true)}
      >
        {place ? "Change" : "Choose"}
      </Button>
      <PlacePickerDialog
        open={open}
        onOpenChange={setOpen}
        title="Where are you putting these?"
        description="Bottles you add go there until you change it. Polishes you already have stay where they are."
        current={place}
        onPick={(next) => {
          takesFocus = (next === null) !== (place === null);
          runPlace.set(next);
        }}
      />
    </div>
  );
}
