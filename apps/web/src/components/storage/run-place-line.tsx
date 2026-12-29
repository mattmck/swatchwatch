"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Package } from "lucide-react";
import type { StoragePlaceRef } from "swatchwatch-shared";
import type { StoragePlacesState } from "@/lib/storage-places-store";
import { PlacePickerDialog } from "@/components/storage/place-picker-dialog";
import { Button } from "@/components/ui/button";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { useRunPlace } from "@/hooks/use-run-place";
import { backSteps } from "@/lib/back-step";
import { runPlace } from "@/lib/run-place";
import { useUserFeatures } from "@/lib/use-user-features";
import { cn } from "@/lib/utils";

/** The first place was made and chosen: the line comes back on top of the page, and takes the focus along. */
let takesFocus = false;

/**
 * Where Rapid Add shows the line, one of the two. `onTop`, with the camera, from the start (#1134): it has to be set before
 * the first bottle. `below`, for a user who has no place yet: the camera comes first then.
 */
export function useRunPlaceLine(): { onTop: ReactNode; below: ReactNode } {
  const { storagePlaces: enabled } = useUserFeatures();
  const place = useRunPlace();
  const state = useStoragePlaces();
  const [choosing, setChoosing] = useState(false);
  // While the places are not known it is on top, where it is for everyone who has any.
  const wanted = place !== null || state.places === null || state.places.length > 0;
  const [isOnTop, setIsOnTop] = useState(wanted);
  // Not under an open dialog, which would close with it: the first place is made in there.
  if (!choosing && isOnTop !== wanted) setIsOnTop(wanted);
  if (!enabled) return { onTop: null, below: null };
  const line = <RunPlaceLine place={place} state={state} open={choosing} onOpenChange={setChoosing} moves={!isOnTop} />;
  return isOnTop ? { onTop: line, below: null } : { onTop: null, below: line };
}

/**
 * "Putting these in: Bin 3" on Rapid Add (#1117). Every bottle added from here on goes there, until it is
 * changed or the tab is closed; one the user has already stays where it is.
 */
function RunPlaceLine({
  place,
  state: { places, loading, failed },
  open,
  onOpenChange: setOpen,
  moves,
}: {
  place: StoragePlaceRef | null;
  state: StoragePlacesState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Choosing a place takes the line to the top of the page. */
  moves: boolean;
}) {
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
          takesFocus = moves && next !== null;
          runPlace.set(next);
        }}
      />
    </div>
  );
}
