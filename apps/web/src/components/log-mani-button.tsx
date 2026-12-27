"use client";

import { useRef, useState } from "react";
import { CalendarHeart, Loader2 } from "lucide-react";
import type { ManicureMutationResponse, ManicureWearStat, Polish } from "swatchwatch-shared";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ApiError, createManicure, getPolish } from "@/lib/api";
import { ManiChangedError, ManiUnreadError, deleteShownMani, findNotLoggable, notLoggableText } from "@/lib/fresh-mani";
import {
  canLogPolish,
  maniErrorMessage,
  quickLogRequest,
  toLocalIsoDate,
  type QuickLogCompanion,
} from "@/lib/mani-log";
import { notifyManisChanged } from "@/lib/mani-changes";
import { trackManiLogged } from "@/lib/metrics-events";
import { notifyPolishChanged } from "@/lib/polish-changes";
import { isBareQuickLog, quickLog } from "@/lib/quick-log-attempts";
import { cn } from "@/lib/utils";

/** Toasts that offer Undo stay long enough to be read and reached. */
const UNDO_TOAST = { duration: 8000 };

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
  /** Called with a polish that turned out not to be loggable any more, as it is now: the page is out of date. */
  onNotLoggable?: (current: Polish) => void;
  /** Disabled while offline (a saved copy is shown): the log needs the API. */
  disabled?: boolean;
}

/**
 * One-tap "Log today's mani" for a single polish (issue #269). Logs a manicure dated today
 * (the user's local date) with this polish, then offers Undo in the toast. Another tap, on this or
 * any other one-tap button for the polish, or a retry after a lost answer, finds that same mani
 * instead of logging a second one (#990, `quickLog`); a second mani on one day is logged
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
  onNotLoggable,
  disabled = false,
}: LogManiButtonProps) {
  const [pending, setPending] = useState(false);
  /** Set at once: `pending` disables the button only after the next render. */
  const sending = useRef(false);

  if (!canLogPolish(polish)) return null;

  /** The wear stats as they are now, after a mani that was gone already; null when they could not be read. */
  async function readWearStats(): Promise<ManicureWearStat[] | null> {
    const ids = [polish.id, ...companions.map((companion) => companion.id)];
    const now = await Promise.all(ids.map((id) => getPolish(id))).catch(() => null);
    return now && now.flatMap((p) =>
      p.inventoryItemId
        ? [
            {
              shadeId: p.id,
              inventoryItemId: p.inventoryItemId,
              wearCount: p.wearCount ?? 0,
              lastWornAt: p.lastWornAt ?? null,
              triedAt: p.triedAt ?? null,
            },
          ]
        : []
    );
  }

  async function undo(logged: ManicureMutationResponse) {
    let wearStats: ManicureWearStat[] | null = null;
    try {
      const removed = await deleteShownMani(logged);
      wearStats = removed.wearStats ?? (await readWearStats());
      if (wearStats) onWearStatsChange?.(wearStats);
      toast(removed.byUs ? "Mani removed" : "That mani was already removed");
    } catch (err: unknown) {
      if (err instanceof ManiChangedError) {
        toast.error("The mani wasn't removed", {
          description: "It was changed somewhere else since. Open the mani log to see it, or to delete it there.",
        });
      } else {
        toast.error("The mani wasn't removed", {
          ...UNDO_TOAST,
          description: maniErrorMessage(err instanceof ManiUnreadError ? err.cause : err, "Please try again."),
          action: { label: "Try again", onClick: () => void undo(logged) },
        });
      }
    } finally {
      notifyManisChanged(wearStats);
    }
  }

  /** The API refused it. When a polish was archived or removed meanwhile, say so and tell the page. */
  async function describeRefusal(err: unknown): Promise<string> {
    if (err instanceof ApiError && [400, 404].includes(err.status)) {
      const current = await findNotLoggable([polish.id, ...companions.map((companion) => companion.id)]);
      if (current) {
        onNotLoggable?.(current);
        notifyPolishChanged(current);
        return `${notLoggableText(current)} Nothing was logged.`;
      }
    }
    return maniErrorMessage(err, "Please try again.");
  }

  async function handleClick() {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    try {
      const request = quickLogRequest(polish, toLocalIsoDate(new Date()), companions);
      const { logged, isRepeat } = await quickLog(request, createManicure);
      onWearStatsChange?.(logged.wearStats);
      notifyManisChanged(logged.wearStats);
      if (!isRepeat) {
        trackManiLogged({ polishCount: logged.polishes.length, via: "quick" });
        onLogged?.(logged.id);
      }
      // A mani from earlier may have a photo, notes or more polishes by now, which Undo would delete too (#1017).
      const undoable = !logged.alreadyLogged || isBareQuickLog(logged, request);
      const stat = logged.wearStats.find((s) => s.shadeId === polish.id);
      toast.success(isRepeat ? "Already in today's log" : "Logged today's mani", {
        ...UNDO_TOAST,
        id: `mani-${logged.id}`,
        description: `${polish.brand} ${polish.name}${stat ? ` · worn ${stat.wearCount}×` : ""}${
          companions.length > 0 ? ` + ${companions.length} more` : ""
        }${undoable ? "" : ". To change or delete it, open the mani log."}`,
        action: undoable ? { label: "Undo", onClick: () => void undo(logged) } : undefined,
      });
    } catch (err: unknown) {
      toast.error("Couldn't log the mani", { description: await describeRefusal(err) });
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
