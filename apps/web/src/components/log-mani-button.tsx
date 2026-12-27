"use client";

import { useRef, useState } from "react";
import { CalendarHeart, Loader2 } from "lucide-react";
import type { ManicureWearStat, Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, createManicure, deleteManicure } from "@/lib/api";
import {
  canLogPolish,
  maniErrorMessage,
  quickLogRequest,
  toLocalIsoDate,
  type QuickLogCompanion,
} from "@/lib/mani-log";
import { trackManiLogged } from "@/lib/metrics-events";
import { isStillQuickLog, quickLogAttempts } from "@/lib/quick-log-attempts";
import { cn } from "@/lib/utils";

/** Toasts that offer Undo stay long enough to be read and reached, with a finger-sized button. */
const UNDO_TOAST = { duration: 8000, classNames: { actionButton: "pointer-coarse:min-h-11 pointer-coarse:!px-4" } };

interface LogManiButtonProps {
  polish: Pick<Polish, "id" | "brand" | "name" | "status" | "finish" | "finishes" | "productCategory">;
  /** `icon` renders a compact icon-only button (table rows). */
  variant?: "default" | "icon";
  className?: string;
  /** Called with the recomputed wear stats after a log or an undo. */
  onWearStatsChange?: (stats: ManicureWearStat[]) => void;
  /** Extra polishes logged in the same mani (e.g. "Pick for me" pairings), with their roles. */
  companions?: readonly QuickLogCompanion[];
  /** Called after a successful log (before any undo). */
  onLogged?: (manicureId: string) => void;
  /** Disabled while offline (a saved copy is shown): the log needs the API. */
  disabled?: boolean;
}

/**
 * One-tap "Log today's mani" for a single polish (issue #269). Logs a manicure dated today
 * (the user's local date) with this polish, then offers Undo in the toast. Another tap, on this or
 * any other one-tap button for the polish, or a retry after a lost answer, finds that same mani
 * instead of logging a second one (#990, `quickLogAttempts`); a second mani on one day is logged
 * from `/manis`. Renders nothing for a polish that cannot be logged
 * (`canLogPolish`).
 */
export function LogManiButton({
  polish,
  variant = "default",
  className,
  onWearStatsChange,
  companions = [],
  onLogged,
  disabled = false,
}: LogManiButtonProps) {
  const [pending, setPending] = useState(false);
  /** Set at once: `pending` disables the button only after the next render. */
  const sending = useRef(false);

  if (!canLogPolish(polish)) return null;

  function undo(manicureId: string, requestId: string) {
    deleteManicure(manicureId)
      .then(
        (removed) => onWearStatsChange?.(removed.wearStats),
        (err: unknown) => {
          // Already gone, e.g. by an earlier try whose answer was lost.
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
      )
      .then(() => {
        quickLogAttempts.forget(requestId);
        toast("Mani removed");
      })
      .catch((err: unknown) => {
        toast.error("The mani wasn't removed", {
          ...UNDO_TOAST,
          description: maniErrorMessage(err, "Please try again."),
          action: { label: "Try again", onClick: () => undo(manicureId, requestId) },
        });
      });
  }

  async function handleClick() {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    try {
      const request = quickLogRequest(polish, toLocalIsoDate(new Date()), companions);
      let attempt = quickLogAttempts.find(request);
      let logged = await createManicure({ ...request, clientRequestId: attempt.requestId });
      if (logged.alreadyLogged && !isStillQuickLog(logged, request)) {
        // It was moved to another day, or the polish taken out of it, in the log: this is a new mani.
        quickLogAttempts.forget(attempt.requestId);
        attempt = quickLogAttempts.find(request);
        logged = await createManicure({ ...request, clientRequestId: attempt.requestId });
      }
      const { requestId, confirmed } = attempt;
      const isRepeat = confirmed && logged.alreadyLogged === true;
      quickLogAttempts.confirm(requestId);
      onWearStatsChange?.(logged.wearStats);
      if (!isRepeat) {
        trackManiLogged({ polishCount: logged.polishes.length, via: "quick" });
        onLogged?.(logged.id);
      }
      const stat = logged.wearStats.find((s) => s.shadeId === polish.id);
      toast.success(isRepeat ? "Already in today's log" : "Logged today's mani", {
        ...UNDO_TOAST,
        id: `mani-${logged.id}`,
        description: `${polish.brand} ${polish.name}${stat ? ` · worn ${stat.wearCount}×` : ""}${
          companions.length > 0 ? ` + ${companions.length} more` : ""
        }`,
        action: { label: "Undo", onClick: () => undo(logged.id, requestId) },
      });
    } catch (err: unknown) {
      toast.error("Couldn't log the mani", { description: maniErrorMessage(err, "Please try again.") });
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  const label = `Log today's mani with ${polish.brand} ${polish.name}${
    companions.length > 0 ? ` and ${companions.length} paired ${companions.length === 1 ? "polish" : "polishes"}` : ""
  }`;

  if (variant === "icon") {
    return (
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        className={cn("pointer-coarse:min-h-11 pointer-coarse:min-w-11", className)}
        onClick={handleClick}
        disabled={pending || disabled}
        aria-label={label}
        title="Log today's mani"
      >
        {pending ? <Loader2 className="animate-spin" /> : <CalendarHeart />}
      </Button>
    );
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={className}
      onClick={handleClick}
      disabled={pending || disabled}
      aria-label={label}
    >
      {pending ? <Loader2 className="size-4 animate-spin" /> : <CalendarHeart className="size-4" />}
      {pending ? "Logging…" : "Log today's mani"}
    </Button>
  );
}
