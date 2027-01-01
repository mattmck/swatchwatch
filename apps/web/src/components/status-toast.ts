"use client";

import {
  holdsBottles,
  statusChangeText,
  statusUndoneText,
  undoOfStatusChange,
  type Polish,
  type StatusChangeKind,
} from "swatchwatch-shared";
import { toast } from "sonner";
import { showArchivedToast } from "@/components/archived-toast";
import { statusChangeEvent, type CollectionActionRequest } from "@/lib/collection-actions";
import { changeFreshPolish, isDeletedForGood, notUndoneMessage, PolishChangedError } from "@/lib/fresh-row";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import { notifyPolishChanged } from "@/lib/polish-changes";
import { showPolishToast } from "@/lib/polish-toast";
import { trackEvent } from "@/lib/telemetry";

/** As long as the archive toast: long enough to read and reach Undo. */
const STATUS_TOAST_MS = 10_000;

interface StatusToastOptions extends StatusChangeKind {
  /** The polish as it was read right before the change, not as a row showed it: Undo puts this back. */
  before: Polish;
  /** The polish as the change left it. */
  polish: Polish;
  /** False when the change deleted something that does not come back, or when it is not sure what there was before. */
  canUndo?: boolean;
  /** Where the change was made, for the telemetry of its Undo. */
  source: Parameters<typeof statusChangeEvent>[2];
}

/**
 * "Moved to your wishlist", with Undo: said after every change of status made with one tap, on a list, a map, a
 * shopping list or the polish's page (#1133, #1142). What it says and what its Undo sends are shared with the Expo
 * app (`packages/shared/src/inventory/status-undo.ts`). Undo puts back the status, the bottles and the place, once,
 * and only while nobody changed the polish since. The page on screen by then hears of it through `onPolishChanged`.
 * Says nothing when the status is the one from before: another bottle, or a "no" to the question before details go.
 */
export function showStatusToast({ before, polish, offWishlist, canUndo = true, source }: StatusToastOptions): void {
  if ((polish.status ?? null) === (before.status ?? null)) return;
  if (canUndo && polish.status === "archived" && holdsBottles(before.status)) {
    showArchivedToast({ polish, from: before.status });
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
          const { title, description } = notUndoneMessage(err, polish);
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
  showPolishToast(polish.id, () =>
    toast.success(title, {
      description,
      duration: STATUS_TOAST_MS,
      action: canUndo && !isDeletedForGood(polish) && request ? { label: "Undo", onClick: undo } : undefined,
    })
  );
}
