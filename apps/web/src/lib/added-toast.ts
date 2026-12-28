import type { Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { statusChangeEvent } from "./collection-actions";
import { changedElsewhereMessage, changeFreshPolish, PolishChangedError } from "./fresh-row";
import { isApiUnreachable, loadErrorMessage } from "./offline";
import { notifyPolishChanged } from "./polish-changes";
import { trackEvent } from "./telemetry";

/** Long enough to read and reach Undo. */
const UNDO_TOAST = { duration: 8000 };

/**
 * "Added to your collection", with Undo: one tap on a row adds a bottle, so one tap takes it back.
 * Undo puts the polish where it was, unless it was changed again meanwhile. An archived polish has no
 * Undo here: why it was archived is not in the row, and archiving it again would record another reason.
 * The page on screen by then hears of it through `onPolishChanged`.
 */
export function showAddedToast(before: Polish, added: Polish): void {
  const label = `${added.brand} ${added.name}`;
  const { status } = before;
  function undo() {
    changeFreshPolish(
      added,
      () =>
        status ? { method: "update", body: { status, quantity: before.quantity ?? 0, undoAdd: true } } : { method: "delete" },
      { untouched: true }
    )
      .then((polish) => {
        trackEvent("collection.status_changed", statusChangeEvent("owned", status ?? null, "quick-action"));
        notifyPolishChanged(polish);
        toast(`${label} is no longer in your collection`, {
          description: status === "wishlist" ? "It’s back on your wishlist." : undefined,
        });
      })
      .catch((err: unknown) => {
        if (err instanceof PolishChangedError) {
          notifyPolishChanged(err.current);
          const { title, description } =
            err.current.status === "owned"
              ? { title: `${label} stays in your collection`, description: "It was changed after you added it, so Undo left it alone." }
              : changedElsewhereMessage(err.current);
          toast(title, { description });
          return;
        }
        toast.error(`${label} is still in your collection`, {
          ...UNDO_TOAST,
          description: isApiUnreachable(err) ? loadErrorMessage(err, "") : "Undo didn’t work. Try again in a moment.",
          action: { label: "Try again", onClick: undo },
        });
      });
  }
  toast.success("Added to your collection", {
    ...UNDO_TOAST,
    description: label,
    action: status === "archived" ? undefined : { label: "Undo", onClick: undo },
  });
}
