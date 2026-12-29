"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowDownAZ, ArrowUp, ArrowUpToLine, ChevronLeft, MoreHorizontal, Package, Pencil, Plus, Trash2 } from "lucide-react";
import {
  NO_PLACE,
  STORAGE_PLACES_MAX,
  completeOrder,
  deletePlaceQuestion,
  findPlaceByName,
  moveInOrder,
  moveToTop,
  placeDeletedMessage,
  polishCount,
  sortPlacesByName,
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
  isUnanswered,
  orderStoragePlaces,
  renameStoragePlace,
  storagePlaceProblem,
} from "@/lib/storage-places-api";
import { notifyPlacesChanged } from "@/lib/storage-places-store";

const UNDO_TOAST_MS = 8000;
const SORTED_TOAST = "places-sorted";

/** The polishes that live somewhere: everything the user has there, Destash too, as the counts say. */
const placeHref = (place: string) => `/polishes?status=owned,destash&place=${place}`;

const rowId = (place: { id: string }) => `place-${place.id}`;

const sameOrder = (a: readonly { id: string }[], b: readonly { id: string }[]) => a.every((place, i) => place.id === b[i]?.id);

/** The user's own places (#1117): what lives where, in their order, with their names. */
export default function PlacesPage() {
  const { places, withoutPlace, failed, loading, retry } = useStoragePlaces();
  const { confirm, dialog: confirmDialog } = useConfirm();
  /** "new", or the place that gets another name. */
  const [naming, setNaming] = useState<"new" | StoragePlace | null>(null);
  // The dialog stays until the name is saved or the reason is said.
  const [savingName, setSavingName] = useState(false);
  const closeNaming = () => {
    if (savingName) return false;
    setNaming(null);
    return true;
  };
  const [said, setSaid] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  /** The order that still has to be sent, while an earlier one is on its way: two at once could land in turn. */
  const orderRef = useRef<{ busy: boolean; next: string[] | null }>({ busy: false, next: null });
  // The Undo of a sort is for this page: later it would write over what was changed since.
  useEffect(() => () => void toast.dismiss(SORTED_TOAST), []);
  /** Counts the other changes: an answer about the order from before one of them is out of date. */
  const editsRef = useRef(0);

  async function create(name: string) {
    editsRef.current += 1;
    // Said here and not only by the server: the place is on this very page.
    const taken = findPlaceByName(places ?? [], name);
    if (taken) throw new Error(`You already have a place called ${taken.name}.`);
    try {
      storagePlaces.put(await createStoragePlace({ name }));
    } catch (error) {
      if (!(await cameThrough(error, (now) => findPlaceByName(now, name) !== undefined))) throw error;
    }
    setNaming(null);
  }

  async function rename(place: StoragePlace, name: string) {
    editsRef.current += 1;
    const taken = findPlaceByName(places ?? [], name);
    if (taken && taken.id !== place.id) throw new Error(`You already have a place called ${taken.name}.`);
    if (name !== place.name) {
      try {
        storagePlaces.put(await renameStoragePlace(place.id, name));
      } catch (error) {
        if (!(await cameThrough(error, (now) => now.some((other) => other.id === place.id && other.name === name)))) throw error;
      }
      notifyPlacesChanged();
    }
    setNaming(null);
  }

  function move(place: StoragePlace, to: "up" | "down" | "top") {
    if (!places) return;
    const ids = places.map((other) => other.id);
    const next = to === "top" ? moveToTop(ids, place.id) : moveInOrder(ids, place.id, to);
    if (next.indexOf(place.id) === ids.indexOf(place.id)) return;
    // The order from before a sort does not have this move in it.
    toast.dismiss(SORTED_TOAST);
    reorder(next);
    setSaid(`${place.name} is now ${next.indexOf(place.id) + 1} of ${next.length}`);
  }

  function sortByName() {
    if (!places) return;
    const before = places.map((place) => place.id);
    const sorted = sortPlacesByName(places);
    if (sameOrder(places, sorted)) return;
    reorder(sorted.map((place) => place.id));
    // Her own order is gone with one tap, so it can come back with one.
    toast("Sorted by name", {
      id: SORTED_TOAST,
      duration: UNDO_TOAST_MS,
      action: { label: "Undo", onClick: () => reorder(before) },
    });
  }

  /** Shown at once: going through a list of bins is several taps in a row. */
  function reorder(wanted: readonly string[]) {
    // As they are now: the Undo of a sort comes later, and a place may be new or gone by then.
    const { places: now, withoutPlace: nowhere } = storagePlaces.get();
    if (!now) return;
    const next = completeOrder(now.map((place) => place.id), wanted);
    storagePlaces.put({ places: next.map((id) => now.find((place) => place.id === id)!), withoutPlace: nowhere });
    orderRef.current.next = next;
    void saveOrder();
  }

  async function saveOrder() {
    const order = orderRef.current;
    if (order.busy) return;
    order.busy = true;
    try {
      let saved = null;
      let edits = editsRef.current;
      while (order.next) {
        const ids = order.next;
        order.next = null;
        edits = editsRef.current;
        saved = await orderStoragePlaces(ids);
      }
      if (saved && edits === editsRef.current) storagePlaces.put(saved);
      else if (saved) void storagePlaces.refresh();
    } catch (error) {
      order.next = null;
      // The list then shows the order there is, whichever that is.
      toast.error("The new order may not be saved", { description: loadErrorMessage(error, "Try again in a moment.") });
      void storagePlaces.refresh();
    } finally {
      order.busy = false;
    }
  }

  async function remove(place: StoragePlace) {
    if (!(await confirm({ ...deletePlaceQuestion(place), confirmLabel: "Delete place", destructive: true }))) return;
    setDeleting(place.id);
    editsRef.current += 1;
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
      // Gone all the same, or deleted on another device: that is what was asked for. Without the answer nobody
      // knows which polishes lived there, so there is no Undo.
      const gone =
        storagePlaceProblem(error)?.code === "place_not_found" ||
        (await cameThrough(error, (now) => !now.some((other) => other.id === place.id)));
      if (gone) {
        toast(`${place.name} deleted`);
        notifyPlacesChanged();
      } else {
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
  const sorted = sameOrder(places, sortPlacesByName(places));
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
          {places.length > 1 && (
            <div className="flex justify-end">
              {/* Never `disabled`: it keeps the focus of whoever just used it. */}
              <Button type="button" variant="outline" size="sm" aria-disabled={sorted} className="aria-disabled:opacity-50" onClick={sortByName}>
                <ArrowDownAZ aria-hidden="true" /> Sort by name
              </Button>
            </div>
          )}
          <ul className="divide-y divide-border/60 rounded-2xl border bg-card" aria-label="Your places">
            {places.map((place, index) => (
              <li key={place.id} id={rowId(place)} className="flex items-center gap-1 py-1.5 pr-2 pl-1.5" data-testid="place-row">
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
                    {index > 0 && (
                      <DropdownMenuItem
                        onSelect={() => {
                          move(place, "top");
                          // The menu gives the focus back to its button, which is up there now.
                          requestAnimationFrame(() => document.getElementById(rowId(place))?.scrollIntoView({ block: "center" }));
                        }}
                      >
                        <ArrowUpToLine aria-hidden="true" /> Move to top
                      </DropdownMenuItem>
                    )}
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

      <Dialog open={naming !== null} onOpenChange={(open) => !open && void closeNaming()} onBack={closeNaming}>
        <DialogContent className="sm:max-w-sm" aria-describedby={undefined}>
          <DialogHeader className="text-left">
            <DialogTitle className="pr-8">{naming === "new" || naming === null ? "New place" : `Rename ${naming.name}`}</DialogTitle>
          </DialogHeader>
          {naming !== null && (
            <PlaceNameForm
              initial={naming === "new" ? suggestPlaceName(places) : naming.name}
              submitLabel={naming === "new" ? "Add place" : "Save"}
              onSubmit={(name) => (naming === "new" ? create(name) : rename(naming, name))}
              onSaving={setSavingName}
              onCancel={() => setNaming(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * A change without an answer may have been written all the same: look at the places there are now. False when they
 * cannot be read either, and for a change that was refused.
 */
async function cameThrough(error: unknown, isDone: (places: StoragePlace[]) => boolean): Promise<boolean> {
  if (!isUnanswered(error)) return false;
  await storagePlaces.refresh();
  const { places, failed } = storagePlaces.get();
  return !failed && places !== null && isDone(places);
}

/** The Undo of a delete: the name, its position, and the polishes that nobody has put anywhere since. */
async function bringBack(
  name: string,
  undo: NonNullable<StoragePlaceDeleteResponse["deleted"]["undo"]>,
  /** An earlier try got no answer: a place with that name is then the one it brought back. */
  isRepeat = false
): Promise<void> {
  try {
    const saved = await createStoragePlace({ name, undoDelete: undo });
    // The order from before a sort does not know where this one was.
    toast.dismiss(SORTED_TOAST);
    storagePlaces.put(saved);
    notifyPlacesChanged();
    const { count } = saved.place;
    toast(`${saved.place.name} is back`, {
      description: count > 0 ? `${polishCount(count)} ${count === 1 ? "lives" : "live"} there.` : undefined,
    });
  } catch (error) {
    const refused = storagePlaceProblem(error);
    if (
      (isRepeat && refused?.code === "place_name_taken") ||
      (await cameThrough(error, (now) => findPlaceByName(now, name) !== undefined))
    ) {
      void storagePlaces.refresh();
      notifyPlacesChanged();
      toast(`${name} is back`);
      return;
    }
    // Refused: there is a place with that name again, or no room for one. Trying again cannot work.
    toast.error(refused ? `${name} is still deleted` : `${name} may not be back yet`, {
      duration: UNDO_TOAST_MS,
      description: refused?.error ?? loadErrorMessage(error, "Undo didn’t work. Try again in a moment."),
      action: refused ? undefined : { label: "Try again", onClick: () => void bringBack(name, undo, true) },
    });
  }
}
