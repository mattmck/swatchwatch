"use client";

import {
  holdsBottles,
  statusChangeText,
  statusNotUndoneText,
  statusUndoneText,
  undoOfStatusChange,
  type Polish,
  type StatusChangeKind,
} from "swatchwatch-shared";
import { toast } from "sonner";
import { showArchivedToast } from "@/components/archived-toast";
import { statusChangeEvent, type CollectionActionRequest } from "@/lib/collection-actions";
import { changeFreshPolish, EarlierChangeFailedError, notWrittenMessage, PolishChangedError } from "@/lib/fresh-row";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import { notifyPolishChanged } from "@/lib/polish-changes";
import { trackEvent } from "@/lib/telemetry";

/** As long as the archive toast: long enough to read and reach Undo. */
const STATUS_TOAST_MS = 10_000;

/** The last one of each polish. The next change of it makes the Undo of the one before a refusal, so that one goes. */
const shown = new Map<string, string | number>();

interface StatusToastOptions extends StatusChangeKind {
  /** The polish as it was read right before the change, not as a row showed it: Undo puts this back. */
  before: Polish;
  /** The polish as the change left it. */
  polish: Polish;
  /** False when the change deleted something that does not come back (the user was asked). */
  canUndo?: boolean;
  /** Where the change was made, for the telemetry of its Undo. */
  source: "quick-action" | "menu";
}

/**
 * "Moved to your wishlist", with Undo: said after every change of status made from a row (#1133). What it says and
 * what its Undo sends are shared with the Expo app (`packages/shared/src/inventory/status-undo.ts`). Undo puts back
 * the status, the bottles and the place, once, and only while nobody changed the polish since. The page on screen
 * by then hears of it through `onPolishChanged`.
 */
export function showStatusToast({ before, polish, offWishlist, canUndo = true, source }: StatusToastOptions): void {
  const earlier = shown.get(polish.id);
  if (earlier !== undefined) toast.dismiss(earlier);

  if (polish.status === "archived" && holdsBottles(before.status)) {
    // What the API recorded, which the toast offers to correct.
    const reason = before.status === "destash" ? "decluttered" : "used_up";
    shown.set(polish.id, showArchivedToast({ polish, reason }));
    return;
  }

  const label = `${polish.brand} ${polish.name}`;
  const undoing = undoOfStatusChange(before, polish, { offWishlist });
  const request: CollectionActionRequest | null =
    undoing && (undoing.kind === "update" ? { method: "update", body: undoing.patch } : { method: "delete" });

  function undo() {
    changeFreshPolish(polish, () => request, { untouchedSince: polish })
      .then((restored) => {
        trackEvent("collection.status_changed", statusChangeEvent(polish.status, restored.status ?? null, source));
        notifyPolishChanged(restored);
        const { title, description } = statusUndoneText(restored);
        toast(title, { description });
      })
      .catch((err: unknown) => {
        if (err instanceof PolishChangedError) {
          notifyPolishChanged(err.current);
          const isStillThere = (err.current.status ?? null) === (polish.status ?? null);
          const { title, description } =
            isStillThere && !(err instanceof EarlierChangeFailedError) ? statusNotUndoneText(err.current) : notWrittenMessage(err);
          toast(title, { description });
          return;
        }
        toast.error(`${label} was not moved back`, {
          duration: STATUS_TOAST_MS,
          description: isApiUnreachable(err) ? loadErrorMessage(err, "") : "Undo didn’t work. Try again in a moment.",
          action: { label: "Try again", onClick: undo },
        });
      });
  }

  const { title, description } = statusChangeText(before, polish, { offWishlist });
  shown.set(
    polish.id,
    toast.success(title, {
      description,
      duration: STATUS_TOAST_MS,
      action: canUndo && request ? { label: "Undo", onClick: undo } : undefined,
    })
  );
}
