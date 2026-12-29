"use client";

import { useState } from "react";
import { ARCHIVE_REASONS, ARCHIVE_REASON_LABELS, type ArchiveReason, type Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { changeFreshPolish, notWrittenMessage, PolishChangedError } from "@/lib/fresh-row";
import { archiveReasonUpdate, bottlesText, undoArchiveUpdate } from "@/lib/inventory-status";
import { isApiUnreachable, loadErrorMessage } from "@/lib/offline";
import { notifyPolishChanged } from "@/lib/polish-changes";
import { cn } from "@/lib/utils";

/** How long the archive toast stays up: long enough to pick a reason. */
const ARCHIVED_TOAST_MS = 10_000;

interface ArchivedToastOptions {
  /** The polish as it was archived. */
  polish: Polish;
  /** Why it was archived, as the API recorded it: `used_up` out of the collection, `decluttered` out of Destash. */
  reason?: ArchiveReason;
  /**
   * Called with the polish the API returned after a reason change or an undo. `onPolishChanged` tells the
   * page on screen as well, which may be another one by then.
   */
  onUpdated?: (polish: Polish) => void;
}

/** The polish was changed somewhere else, so nothing was written: say so and show it as it is. */
function tellChanged(err: PolishChangedError, onUpdated: ArchivedToastOptions["onUpdated"]) {
  onUpdated?.(err.current);
  const { title, description } = notWrittenMessage(err);
  toast(title, { description });
}

/**
 * "Archived — Used up · Gave away · Undo" (decision D5c). Shown after an owned polish is
 * archived by running out (− on the last bottle, or saving 0 bottles in the edit form) or from the
 * menu, or a Destash one from the menu. The API already recorded the reason; picking the other one corrects it. Undo puts back what
 * the API recorded with it: the status and every bottle there were (#1039).
 */
export function showArchivedToast({ polish, reason, onUpdated }: ArchivedToastOptions) {
  const label = `${polish.brand} ${polish.name}`;
  const told = (now: Polish) => {
    onUpdated?.(now);
    notifyPolishChanged(now);
  };
  function undo() {
    changeFreshPolish(polish, (now) => ({ method: "update", body: undoArchiveUpdate(now) }))
      .then((restored) => {
        told(restored);
        toast(restored.status === "destash" ? `${label} is marked Destash again` : `${label} is back in your collection`, {
          description: bottlesText(restored),
        });
      })
      .catch((err: unknown) => {
        if (err instanceof PolishChangedError) {
          tellChanged(err, told);
          return;
        }
        toast.error(`${label} is still archived`, {
          duration: ARCHIVED_TOAST_MS,
          description: isApiUnreachable(err) ? loadErrorMessage(err, "") : "Undo didn’t work. Try again in a moment.",
          action: { label: "Try again", onClick: undo },
        });
      });
  }
  return toast.success("Archived", {
    description: <ArchiveReasonPicker polish={polish} reason={reason} onUpdated={told} />,
    duration: ARCHIVED_TOAST_MS,
    action: { label: "Undo", onClick: undo },
  });
}

function ArchiveReasonPicker({ polish, reason: recorded = "used_up", onUpdated }: ArchivedToastOptions) {
  const [reason, setReason] = useState<ArchiveReason>(recorded);
  const [pending, setPending] = useState(false);

  async function choose(next: ArchiveReason) {
    if (next === reason || pending) return;
    const previous = reason;
    setReason(next);
    setPending(true);
    try {
      onUpdated?.(await changeFreshPolish(polish, () => ({ method: "update", body: archiveReasonUpdate(next) })));
    } catch (err: unknown) {
      setReason(previous);
      if (err instanceof PolishChangedError) {
        tellChanged(err, onUpdated);
        return;
      }
      toast.error("Couldn't save the reason", {
        description: loadErrorMessage(err, "Please try again."),
      });
    } finally {
      setPending(false);
    }
  }

  return (
    <span className="flex flex-wrap items-center gap-1">
      <span className="w-full">
        {polish.brand} {polish.name}
      </span>
      {ARCHIVE_REASONS.map((value) => (
        <button
          key={value}
          type="button"
          className={cn(
            "-ml-1 mr-2 rounded px-1 underline-offset-2 hover:underline disabled:opacity-60 pointer-coarse:min-h-11 pointer-coarse:px-2",
            reason === value && "font-semibold underline"
          )}
          aria-pressed={reason === value}
          disabled={pending}
          onClick={() => choose(value)}
        >
          {ARCHIVE_REASON_LABELS[value]}
        </button>
      ))}
    </span>
  );
}
