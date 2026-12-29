"use client";

import { useEffect, useState } from "react";
import { canHavePlace, placeOfPolish, type Polish, type StoragePlaceRef } from "swatchwatch-shared";
import { PlaceLine } from "@/components/storage/place-line";
import { Button } from "@/components/ui/button";
import { useRunPlace } from "@/hooks/use-run-place";
import { getPolish } from "@/lib/api";
import { loadErrorMessage } from "@/lib/offline";
import { movePolishes } from "@/lib/storage-places";
import { onPlacesChanged } from "@/lib/storage-places-store";
import { useUserFeatures } from "@/lib/use-user-features";

/**
 * On a scan of a polish the user has: where it lives, and one tap to put it in the bin that is being gone through
 * (#1117). Never by itself: a scan does not say that the bottle belongs here. `to`: the place the run had when
 * the bottle was scanned, for one that waited; else the one on the page now.
 */
export function OwnedPlace({ shadeId, to }: { shadeId: string; to?: StoragePlaceRef | null }) {
  const { storagePlaces } = useUserFeatures();
  const current = useRunPlace();
  const target = to === undefined ? current : to;
  const [polish, setPolish] = useState<Polish | null>(null);
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!storagePlaces) return;
    let cancelled = false;
    let latest = 0;
    // Where it lives is an extra on this card: without an answer the card is as it was before places.
    const read = () => {
      const mine = ++latest;
      void getPolish(shadeId).then((now) => !cancelled && mine === latest && setPolish(now), () => undefined);
    };
    read();
    const stop = onPlacesChanged(read);
    return () => {
      cancelled = true;
      stop();
    };
  }, [shadeId, storagePlaces]);

  if (!storagePlaces || polish?.id !== shadeId || !canHavePlace(polish.status)) return null;
  const put = async (place: StoragePlaceRef, button: HTMLElement) => {
    setMoving(true);
    setError(null);
    try {
      await movePolishes([polish], place);
      // The button goes once the card knows where the polish is now, and the focus would go with it.
      const active = document.activeElement;
      if (!active || active === document.body || active === button) {
        document.querySelector<HTMLElement>("[data-testid='place-line'] button")?.focus({ preventScroll: true });
      }
    } catch (failure) {
      setError(loadErrorMessage(failure, "It was not moved. Try again."));
    } finally {
      setMoving(false);
    }
  };
  return (
    <div className="space-y-2 text-foreground">
      <PlaceLine polish={polish} />
      {target && placeOfPolish(polish)?.id !== target.id && (
        <Button type="button" variant="outline" disabled={moving} onClick={(event) => void put(target, event.currentTarget)}>
          {moving ? "Moving…" : `Put it in ${target.name}`}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
