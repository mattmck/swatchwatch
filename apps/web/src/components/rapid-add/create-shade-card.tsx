"use client";

import { useMemo, useState } from "react";
import {
  canSubmitCreateCard,
  type CaptureBrandConflict,
  type CaptureBrandRef,
  type CreateCardEdits,
  type CreateCardModel,
} from "swatchwatch-shared";
import { Heart } from "lucide-react";
import { FieldNote } from "@/components/rapid-add/field-note";
import { PolishTip } from "@/components/polish-tip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useReferenceData } from "@/hooks/use-reference-data";
import { buildFinishOptions } from "@/lib/finish-options";
import { cn } from "@/lib/utils";

const NO_FINISH = "__none__";
const FALLBACK_HEX = "#cccccc";

/**
 * On a phone held sideways the form is taller than the screen: its buttons stay at the bottom while
 * the fields scroll under them, as on the other results (`STICKY_FOOTER_CLASS` in `verdict-card.tsx`).
 * Upright the whole form fits, and pinned buttons would sit over it when the keyboard is up.
 */
const SIDEWAYS_STICKY_FOOTER_CLASS =
  "phone:landscape:sticky phone:landscape:bottom-0 phone:landscape:z-[1] phone:landscape:-mx-4 phone:landscape:-mb-4 phone:landscape:rounded-b-2xl phone:landscape:border-t phone:landscape:bg-card phone:landscape:px-4 phone:landscape:pt-2 phone:landscape:pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:phone:landscape:-mx-5 md:phone:landscape:-mb-5 md:phone:landscape:px-5";

export interface CreateShadeCardProps {
  card: CreateCardModel;
  brandConflict: CaptureBrandConflict | null;
  /** The create request is in flight. */
  creating: boolean;
  onCreate: (edits: CreateCardEdits, status: "owned" | "wishlist") => void;
  /** Leave without adding: the next bottle. */
  onNext: () => void;
  /** What leaving is called where there is no next scan. */
  nextLabel?: string;
  /** Use the brand read from the bottle for the rest of the batch. */
  onSwitchBrand: (read: CaptureBrandRef) => void;
}

/**
 * The "add it as new" card for a bottle the catalog could not match, prefilled from what the
 * photos showed. Nothing is saved until Add or Wishlist is tapped, and that tap also confirms a
 * brand only read off the bottle: the field says to check it, and takes no tap of its own.
 */
export function CreateShadeCard({ card, brandConflict, creating, onCreate, onNext, nextLabel = "Scan next", onSwitchBrand }: CreateShadeCardProps) {
  const { finishTypes } = useReferenceData();
  const finishOptions = useMemo(
    () => buildFinishOptions(finishTypes, card.finish ? [card.finish] : []),
    [finishTypes, card.finish],
  );
  const [edits, setEdits] = useState<CreateCardEdits>({
    brand: card.brand,
    shadeName: card.shadeName,
    hex: card.hex,
    finish: card.finish,
    brandConfirmed: true,
  });
  const submittable = canSubmitCreateCard(card, edits);
  const brandToCheck = card.brandNeedsConfirm && edits.brand.trim() !== "" && edits.brand.trim() === card.brand;
  /** Add stays off without a brand and a name, so the card says why. */
  const brandMissing = card.brand === "" && edits.brand.trim() === "";
  const nameMissing = card.shadeName === "" && edits.shadeName.trim() === "";
  const read = brandConflict?.read;
  const canSwitch = Boolean(read && edits.brand.trim() !== read.name);

  function switchBrand(ref: CaptureBrandRef) {
    setEdits((current) => ({ ...current, brand: ref.name }));
    onSwitchBrand(ref);
  }

  return (
    // Sideways a field reached with the keyboard stops above the pinned buttons, not behind them.
    <div className="space-y-3 text-foreground phone:landscape:[&_:is(input,button)]:scroll-mb-20">
      <div className="space-y-1">
        <label htmlFor="create-card-brand" className="text-sm font-medium">
          Brand
        </label>
        <Input
          id="create-card-brand"
          value={edits.brand}
          onChange={(e) => setEdits({ ...edits, brand: e.target.value })}
          placeholder="Brand"
          aria-describedby={brandMissing ? "create-card-brand-missing" : undefined}
        />
        {brandMissing && (
          <FieldNote id="create-card-brand-missing">We couldn&apos;t read the brand. Type it to add the bottle.</FieldNote>
        )}
        {brandToCheck && (
          <FieldNote>Read from the bottle, check it.</FieldNote>
        )}
        {read && canSwitch && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>
              You said {brandConflict?.hinted.name}, but this bottle reads {read.name}.
            </span>
            <Button type="button" variant="outline" size="xs" onClick={() => switchBrand(read)}>
              Switch to {read.name}
            </Button>
          </div>
        )}
      </div>

      <div className="space-y-1">
        <label htmlFor="create-card-name" className="text-sm font-medium">
          Shade name
        </label>
        <Input
          id="create-card-name"
          value={edits.shadeName}
          onChange={(e) => setEdits({ ...edits, shadeName: e.target.value })}
          placeholder="Shade name"
          aria-describedby={nameMissing ? "create-card-name-missing" : undefined}
        />
        {nameMissing && (
          <FieldNote id="create-card-name-missing">We couldn&apos;t read the name. Type it to add the bottle.</FieldNote>
        )}
      </div>

      <div className="flex items-start gap-4">
        {/* The polish as it is being described: its color, with the finish on top. */}
        <PolishTip hex={edits.hex} finishes={edits.finish ? [edits.finish] : []} size="xl" className="mt-6" />
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label htmlFor="create-card-hex" className="text-sm font-medium">
              Color
            </label>
            <div className="flex items-center gap-2">
              <input
                id="create-card-hex"
                type="color"
                value={edits.hex ?? FALLBACK_HEX}
                onChange={(e) => setEdits({ ...edits, hex: e.target.value })}
                className="h-11 w-16 cursor-pointer rounded-lg border border-input bg-transparent p-1"
              />
              <span className="font-mono text-sm text-muted-foreground">{edits.hex ?? "not set"}</span>
            </div>
          </div>
          <div className="space-y-1">
            <label htmlFor="create-card-finish" className="text-sm font-medium">
              Finish
            </label>
            <Select
              value={edits.finish ?? NO_FINISH}
              onValueChange={(value) => setEdits({ ...edits, finish: value === NO_FINISH ? null : value })}
            >
              <SelectTrigger id="create-card-finish" aria-label="Finish">
                <SelectValue placeholder="Finish" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_FINISH}>No finish</SelectItem>
                {finishOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      <div className={cn("flex flex-wrap gap-2 max-md:[&>*]:grow", SIDEWAYS_STICKY_FOOTER_CLASS)}>
        <Button type="button" disabled={!submittable || creating} onClick={() => onCreate(edits, "owned")}>
          {creating ? "Adding…" : "Add to collection"}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!submittable || creating}
          onClick={() => onCreate(edits, "wishlist")}
        >
          <Heart aria-hidden /> Wishlist
        </Button>
        <Button type="button" variant="ghost" disabled={creating} onClick={onNext}>
          {nextLabel}
        </Button>
      </div>
    </div>
  );
}
