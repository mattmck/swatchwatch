"use client";

import { useState } from "react";
import { Package } from "lucide-react";
import { canHavePlace, livesInText, placeOfPolish, type Polish } from "swatchwatch-shared";
import { PlacePickerDialog } from "@/components/storage/place-picker-dialog";
import { Button } from "@/components/ui/button";
import { movePolishes } from "@/lib/storage-places";
import { useUserFeatures } from "@/lib/use-user-features";
import { cn } from "@/lib/utils";

/** "Lives in: Bin 3" with Change (#1117), for a polish the user has. The page hears of a change through `onPlacesChanged`. */
export function PlaceLine({
  polish,
  disabled = false,
  className,
}: {
  polish: Pick<Polish, "id" | "brand" | "name" | "status" | "storagePlace">;
  disabled?: boolean;
  className?: string;
}) {
  const features = useUserFeatures();
  const [open, setOpen] = useState(false);
  if (!features.storagePlaces || !canHavePlace(polish.status)) return null;
  const place = placeOfPolish(polish);
  return (
    <div className={cn("flex w-fit max-w-full items-center gap-2 text-sm", className)} data-testid="place-line">
      <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <p className={cn("min-w-0 break-words", !place && "text-muted-foreground")}>{livesInText(place)}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="shrink-0"
        disabled={disabled}
        aria-label={place ? `Change where ${polish.name} lives` : `Choose where ${polish.name} lives`}
        onClick={() => setOpen(true)}
      >
        {place ? "Change" : "Choose"}
      </Button>
      <PlacePickerDialog
        open={open}
        onOpenChange={setOpen}
        title="Where does it live?"
        description={`${polish.brand} ${polish.name}`}
        current={place}
        onPick={(next) => movePolishes([polish], next)}
      />
    </div>
  );
}
