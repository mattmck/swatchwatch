"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronLeft, MoreHorizontal, Package, Pencil, Plus, Trash2 } from "lucide-react";
import {
  NO_PLACE,
  STORAGE_PLACES_MAX,
  deletePlaceQuestion,
  findPlaceByName,
  moveInOrder,
  placeDeletedMessage,
  polishCount,
  suggestPlaceName,
  type StoragePlace,
  type StoragePlaceDeleteResponse,
} from "swatchwatch-shared";
import { toast } from "sonner";
import { BrandSpinner } from "@/components/brand-spinner";
import { useConfirm } from "@/components/confirm-dialog";
import { ErrorState } from "@/components/error-state";
import { PlaceNameForm } from "@/components/storage/place-name-form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useStoragePlaces } from "@/hooks/use-storage-places";
import { DEFAULT_RETURN_TO } from "@/lib/detail-href";
import { loadErrorMessage } from "@/lib/offline";
import { storagePlaces } from "@/lib/storage-places";
import {
  createStoragePlace,
  deleteStoragePlace,
  orderStoragePlaces,
  renameStoragePlace,
  storagePlaceProblem,
} from "@/lib/storage-places-api";
import { notifyPlacesChanged } from "@/lib/storage-places-store";

const UNDO_TOAST_MS = 8000;

/** The polishes that live somewhere: everything the user has there, Destash too, as the counts say. */
const placeHref = (place: string) => `/polishes?status=owned,destash&place=${place}`;

/** The user's own places (#1117): what lives where, in their order, with their names. */
export default function PlacesPage() {
  const { places, withoutPlace, failed, loading, retry } = useStoragePlaces();
  const { confirm, dialog: confirmDialog } = useConfirm();
  /** "new", or the place that gets another name. */
  const [naming, setNaming] = useState<"new" | StoragePlace | null>(null);
  const [said, setSaid] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  /** Counts the taps on the arrows: only the answer to the last one says how the order is. */
  const orderRef = useRef(0);

  async function create(name: string) {
    // Said here and not only by the server: the place is on this very page.
    const taken = findPlaceByName(places ?? [], name);
    if (taken) throw new Error(`You already have a place called ${taken.name}.`);
    storagePlaces.put(await createStoragePlace({ name }));
    setNaming(null);
  }

  async function rename(place: StoragePlace, name: string) {
    const taken = findPlaceByName(places ?? [], name);
    if (taken && taken.id !== place.id) throw new Error(`You already have a place called ${taken.name}.`);
    if (name !== place.name) {
      storagePlaces.put(await renameStoragePlace(place.id, name));
      notifyPlacesChanged();
    }
    setNaming(null);
  }

  function move(place: StoragePlace, direction: "up" | "down") {
    if (!places) return;
    const ids = places.map((other) => other.id);
    const next = moveInOrder(ids, place.id, direction);
    if (next.indexOf(place.id) === ids.indexOf(place.id)) return;
    // Shown at once: going through a list of bins is several taps in a row.
    storagePlaces.put({ places: next.map((id) => places.find((other) => other.id === id)!), withoutPlace });
    setSaid(`${place.name} is now ${next.indexOf(place.id) + 1} of ${next.length}`);
    const mine = ++orderRef.current;
    orderStoragePlaces(next).then(
      (saved) => {
        if (mine === orderRef.current) storagePlaces.put(saved);
      },
      (error: unknown) => {
        if (mine !== orderRef.current) return;
        toast.error("The new order was not saved", { description: loadErrorMessage(error, "Try again in a moment.") });
        void storagePlaces.refresh();
      }
    );
  }

  async function remove(place: StoragePlace) {
    if (!(await confirm({ ...deletePlaceQuestion(place), confirmLabel: "Delete place", destructive: true }))) return;
    setDeleting(place.id);
    try {
      const answer = await deleteStoragePlace(place.id);
      storagePlaces.put(answer);
      notifyPlacesChanged();
      const { title, description } = placeDeletedMessage(answer.deleted);
      const { undo } = answer.deleted;
      toast(title, {
        description,
        duration: UNDO_TOAST_MS,
        action: undo ? { label: "Undo", onClick: () => void bringBack(answer.deleted.name, undo) } : undefined,
      });
    } catch (error) {
      // Gone already, deleted on another device: that is what was asked for.
      if (storagePlaceProblem(error)?.code !== "place_not_found") {
        toast.error(`${place.name} was not deleted`, { description: loadErrorMessage(error, "Try again in a moment.") });
      }
      void storagePlaces.refresh();
    } finally {
      setDeleting(null);
    }
  }

  if (!places) {
    return failed && !loading ? (
      <ErrorState message={loadErrorMessage(failed, "Your places could not be loaded.")} onRetry={retry} />
    ) : (
      <div>
        <h1 className="heading-page">Places</h1>
        <BrandSpinner label="Loading your places…" />
      </div>
    );
  }

  const full = places.length >= STORAGE_PLACES_MAX;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {confirmDialog}
      <Link
        href={DEFAULT_RETURN_TO}
        className="-ml-1 inline-flex min-h-9 items-center gap-1 rounded-md px-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        My Collection
      </Link>
      <div className="flex items-center justify-between gap-3">
        <h1 className="heading-page">Places</h1>
        {places.length > 0 && !full && (
          <Button type="button" className="shrink-0" onClick={() => setNaming("new")}>
            <Plus aria-hidden="true" /> New place
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">Your bins, boxes and drawers. Each polish lives in one.</p>
      <p role="status" className="sr-only">
        {said}
      </p>

      {places.length === 0 ? (
        <section className="rounded-2xl border bg-card p-6">
          <Package className="mb-3 size-6 text-muted-foreground" aria-hidden="true" />
          <h2 className="heading-card">Name your first place</h2>
          <p className="mt-1 mb-4 text-sm text-muted-foreground">
            Then put polishes in it: tap Select in My Collection, or go through a bin with Rapid Add.
          </p>
          <PlaceNameForm submitLabel="Add place" onSubmit={create} />
        </section>
      ) : (
        <>
          <ul className="divide-y divide-border/60 rounded-2xl border bg-card" aria-label="Your places">
            {places.map((place, index) => (
              <li key={place.id} className="flex items-center gap-1 py-1.5 pr-2 pl-1.5" data-testid="place-row">
                {/* Never `disabled`: at the end of the list the button keeps the focus of whoever got it there. */}
                {(["up", "down"] as const).map((direction) => {
                  const atEnd = direction === "up" ? index === 0 : index === places.length - 1;
                  const Arrow = direction === "up" ? ArrowUp : ArrowDown;
                  return (
                    <Button
                      key={direction}
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${place.name} ${direction}`}
                      aria-disabled={atEnd}
                      className="size-11 aria-disabled:opacity-30"
                      onClick={(event) => {
                        const button = event.currentTarget;
                        move(place, direction);
                        // The row moved in the page, which drops the focus.
                        requestAnimationFrame(() => button.focus({ preventScroll: true }));
                      }}
                    >
                      <Arrow aria-hidden="true" />
                    </Button>
                  );
                })}
                <Link
                  href={placeHref(place.id)}
                  className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-md px-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="break-words font-semibold">{place.name}</span>
                  <span className="text-sm text-muted-foreground">{polishCount(place.count)}</span>
                </Link>
                <DropdownMenu modal={false}>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-11"
                      aria-label={`More for ${place.name}`}
                      disabled={deleting === place.id}
                    >
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" collisionPadding={16}>
                    <DropdownMenuItem onSelect={() => setNaming(place)}>
                      <Pencil aria-hidden="true" /> Rename
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => void remove(place)}>
                      <Trash2 aria-hidden="true" /> Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
          {withoutPlace > 0 && (
            <p className="px-1 text-sm">
              <Link href={placeHref(NO_PLACE)} className="inline-flex min-h-11 items-center underline underline-offset-4">
                {polishCount(withoutPlace)} without a place
              </Link>
            </p>
          )}
          {full && <p className="px-1 text-sm text-muted-foreground">That is {places.length} places, as many as there can be.</p>}
        </>
      )}

      <Dialog open={naming !== null} onOpenChange={(open) => !open && setNaming(null)}>
        <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
          <DialogHeader className="text-left">
            <DialogTitle className="pr-8">{naming === "new" || naming === null ? "New place" : `Rename ${naming.name}`}</DialogTitle>
          </DialogHeader>
          {naming !== null && (
            <PlaceNameForm
              initial={naming === "new" ? suggestPlaceName(places) : naming.name}
              submitLabel={naming === "new" ? "Add place" : "Save"}
              onSubmit={(name) => (naming === "new" ? create(name) : rename(naming, name))}
              onCancel={() => setNaming(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The Undo of a delete: the name, its position, and the polishes that nobody has put anywhere since. */
async function bringBack(name: string, undo: NonNullable<StoragePlaceDeleteResponse["deleted"]["undo"]>): Promise<void> {
  try {
    const saved = await createStoragePlace({ name, undoDelete: undo });
    storagePlaces.put(saved);
    notifyPlacesChanged();
    const { count } = saved.place;
    toast(`${saved.place.name} is back`, {
      description: count > 0 ? `${polishCount(count)} ${count === 1 ? "lives" : "live"} there.` : undefined,
    });
  } catch (error) {
    // There is a place with that name again, or no room for one: trying again cannot work.
    const refused = storagePlaceProblem(error);
    toast.error(`${name} is still deleted`, {
      duration: UNDO_TOAST_MS,
      description: refused?.error ?? loadErrorMessage(error, "Undo didn’t work. Try again in a moment."),
      action: refused ? undefined : { label: "Try again", onClick: () => void bringBack(name, undo) },
    });
  }
}
