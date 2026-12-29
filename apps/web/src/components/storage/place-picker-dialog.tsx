"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, Loader2, Package, PackageX, Plus } from "lucide-react";
import {
  STORAGE_PLACES_MAX,
  findPlaceByName,
  polishCount,
  suggestPlaceName,
  type StoragePlaceRef,
} from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PlaceNameForm } from "@/components/storage/place-name-form";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { loadErrorMessage } from "@/lib/offline";
import { storagePlaces } from "@/lib/storage-places";
import { createStoragePlace, storagePlaceProblem } from "@/lib/storage-places-api";
import { cn } from "@/lib/utils";

interface PlacePickerProps {
  /** Where it is now, ticked in the list; undefined when that is not one place. */
  current?: StoragePlaceRef | null;
  /** What the choice does. The dialog closes when it is done, and says what went wrong when it rejects. */
  onPick: (place: StoragePlaceRef | null) => Promise<unknown> | void;
  /** What "No place" is called here. */
  noneLabel?: string;
}

/** Choose one of the user's places, none, or make a new one (#1117). One tap on a place is the whole answer. */
export function PlacePickerDialog({
  open,
  onOpenChange,
  title,
  description,
  ...picker
}: PlacePickerProps & { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: ReactNode }) {
  // It stays while a choice is on its way: closed, nobody would hear that it failed.
  const [saving, setSaving] = useState(false);
  const close = () => {
    if (saving) return false;
    onOpenChange(false);
    return true;
  };
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : void close())} onBack={close}>
      <DialogContent className="sm:max-w-md" {...(description ? {} : { "aria-describedby": undefined })}>
        <DialogHeader className="text-left">
          <DialogTitle className="pr-8">{title}</DialogTitle>
          {description && <DialogDescription className="break-words">{description}</DialogDescription>}
        </DialogHeader>
        <PlacePicker {...picker} onSaving={setSaving} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

const ROW_CLASS =
  "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-60";

function PlacePicker({ current, onPick, noneLabel = "No place", onDone, onSaving }: PlacePickerProps & { onDone: () => void; onSaving: (saving: boolean) => void }) {
  const { places, failed, loading, retry } = useStoragePlaces();
  const [naming, setNaming] = useState(false);
  /** The place whose choice is on its way; "" for none. */
  const [picking, setPicking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Of the name form: the rows wait for it too. */
  const [creating, setCreating] = useState(false);
  const busy = picking !== null || creating;

  async function pick(place: StoragePlaceRef | null) {
    if (picking !== null) return;
    setPicking(place?.id ?? "");
    setError(null);
    onSaving(true);
    try {
      await onPick(place);
      onSaving(false);
      onDone();
    } catch (failure) {
      onSaving(false);
      // Deleted on another device meanwhile: the list shows what there is now.
      if (storagePlaceProblem(failure)?.code === "place_not_found") void storagePlaces.refresh();
      setError(loadErrorMessage(failure, "That could not be saved. Try again."));
      setPicking(null);
    }
  }

  async function create(name: string) {
    // The name of one there is: that is the place that was meant.
    let place: StoragePlaceRef | undefined = findPlaceByName(places ?? [], name);
    if (!place) {
      try {
        const saved = await createStoragePlace({ name });
        storagePlaces.put(saved);
        place = saved.place;
      } catch (failure) {
        place = storagePlaceProblem(failure)?.place;
        if (!place) throw failure;
        // Made on another device since the list was read: the page looks its places up there.
        await storagePlaces.refresh();
      }
    }
    setNaming(false);
    await pick(place);
  }

  if (!places) {
    return failed && !loading ? (
      <div role="alert" className="space-y-3 text-sm">
        <p>{loadErrorMessage(failed, "Your places could not be loaded.")}</p>
        <Button type="button" variant="outline" onClick={retry}>
          Try again
        </Button>
      </div>
    ) : (
      <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading your places…
      </p>
    );
  }

  const full = places.length >= STORAGE_PLACES_MAX;
  // Without a place there is nothing to choose from yet: straight to the first one's name.
  const showForm = !full && (naming || places.length === 0);
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {places.length > 0 && (
        <ul className="-mx-3 max-h-[50dvh] overflow-y-auto px-px py-px" aria-label="Your places">
          {places.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                className={ROW_CLASS}
                aria-current={current?.id === place.id || undefined}
                disabled={busy}
                onClick={() => void pick(place)}
              >
                <Package className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 break-words font-medium">{place.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{polishCount(place.count)}</span>
                <PickMark picking={picking === place.id} current={current?.id === place.id} />
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className={ROW_CLASS}
              aria-current={current === null || undefined}
              disabled={busy}
              onClick={() => void pick(null)}
            >
              <PackageX className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1">{noneLabel}</span>
              <PickMark picking={picking === ""} current={current === null} />
            </button>
          </li>
        </ul>
      )}
      {showForm ? (
        <div className={cn(places.length > 0 && "border-t pt-3")}>
          {places.length === 0 && (
            <p className="mb-3 text-sm text-muted-foreground">
              Name the first bin, box or drawer. You can add more, and change the names later.
            </p>
          )}
          <PlaceNameForm
            initial={suggestPlaceName(places)}
            submitLabel="Add and use it"
            onSubmit={create}
            onSaving={(saving) => {
              setCreating(saving);
              onSaving(saving);
            }}
            onCancel={places.length > 0 ? () => setNaming(false) : undefined}
          />
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          {full ? (
            <p className="text-sm text-muted-foreground">You have {places.length} places, as many as there can be.</p>
          ) : (
            <Button type="button" variant="outline" disabled={busy} onClick={() => setNaming(true)}>
              <Plus aria-hidden="true" /> New place
            </Button>
          )}
          {/* Gone from the page, nobody would hear that the choice failed. */}
          {busy ? (
            <Button type="button" variant="link" className="px-1" disabled>
              Manage places
            </Button>
          ) : (
            <Button asChild variant="link" className="px-1">
              <Link href="/polishes/places">Manage places</Link>
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

function PickMark({ picking, current }: { picking: boolean; current: boolean }) {
  if (picking) return <Loader2 className="size-4 shrink-0 animate-spin" aria-label="Saving" />;
  return current ? <Check className="size-4 shrink-0 text-primary" aria-hidden="true" /> : <span className="size-4 shrink-0" />;
}
