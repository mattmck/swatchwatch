"use client";

import { useState } from "react";
import { ARCHIVE_REASONS, ARCHIVE_REASON_LABELS, type ArchiveReason, type Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { changedElsewhereMessage, changeFreshPolish, PolishChangedError } from "@/lib/fresh-row";
import { archiveReasonUpdate, bottlesText, undoArchiveUpdate } from "@/lib/inventory-status";
import { cn } from "@/lib/utils";

/** How long the archive toast stays up: long enough to pick a reason. */
const ARCHIVED_TOAST_MS = 10_000;

interface ArchivedToastOptions {
  /** The polish as it was archived. */
  polish: Polish;
  /** Called with the polish as it is after a reason change or an undo, or as someone else left it. */
  onUpdated?: (polish: Polish) => void;
}

/** The polish was changed somewhere else, so nothing was written: say so and show it as it is. */
function tellChanged(err: PolishChangedError, onUpdated: ArchivedToastOptions["onUpdated"]) {
  onUpdated?.(err.current);
  const { title, description } = changedElsewhereMessage(err.current);
  toast(title, { description });
}

/**
 * "Archived — Used up · Gave away · Undo" (decision D5c). Shown after an owned polish is
 * archived by running out (− on the last bottle, or saving 0 bottles in the edit form) or from the
 * menu. The API already recorded `used_up`; picking Gave away corrects the reason. Undo puts back what
 * the API recorded with it: the status and every bottle there were (#1071).
 */
export function showArchivedToast({ polish, onUpdated }: ArchivedToastOptions) {
  const id = toast.success("Archived", {
    description: <ArchiveReasonPicker polish={polish} onUpdated={onUpdated} />,
    duration: ARCHIVED_TOAST_MS,
    action: {
      label: "Undo",
      onClick: () => {
        changeFreshPolish(polish, (now) => ({ method: "update", body: undoArchiveUpdate(now) }))
          .then((restored) => {
            onUpdated?.(restored);
            toast(`${polish.brand} ${polish.name} is back in your collection`, { description: bottlesText(restored) });
          })
          .catch((err: unknown) => {
            if (err instanceof PolishChangedError) {
              tellChanged(err, onUpdated);
              return;
            }
            toast.error("Undo failed", {
              description: err instanceof Error ? err.message : "Could not restore the polish.",
            });
          });
      },
    },
  });
  return id;
}

function ArchiveReasonPicker({ polish, onUpdated }: ArchivedToastOptions) {
  const [reason, setReason] = useState<ArchiveReason>("used_up");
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
        description: err instanceof Error ? err.message : "Please try again.",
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
            "-ml-1 mr-2 rounded px-1 underline-offset-2 hover:underline disabled:opacity-60",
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
