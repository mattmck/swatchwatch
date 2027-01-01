"use client";

import { AlertCircle, CircleCheck, Hourglass, ListChecks, Undo2, Volume2, VolumeX } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useToastsClearOf } from "@/hooks/rapid-add/use-toasts-clear-of";
import type { InventoryRun } from "@/hooks/rapid-add/use-inventory-run";
import { clockTime, type RunNotice } from "@/lib/inventory-run";
import { SHELF_MAX_ENTRIES } from "@/lib/rapid-add-shelf";
import { canSpeak } from "@/lib/speak";
import { cn } from "@/lib/utils";

/** Turns inventory mode on (#533). It is off until someone does, and is remembered for them on this device. */
export function InventoryModeSwitch({ inventory }: { inventory: InventoryRun }) {
  return (
    // The whole row is the label, so a thumb does not have to find the switch itself.
    <label
      htmlFor="inventory-mode"
      className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-1.5"
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium">Inventory mode</span>
        <span id="inventory-mode-hint" className="block text-xs text-muted-foreground">
          Bottles we&apos;re sure about are added as you scan. The rest wait for you at the end.
        </span>
      </span>
      <Switch
        id="inventory-mode"
        checked={inventory.on}
        onCheckedChange={(on) => inventory.switchMode(on)}
        aria-label="Inventory mode"
        aria-describedby="inventory-mode-hint"
        // The page makes every button 44 px tall by touch; here the row is the target.
        className="pointer-coarse:min-h-0!"
      />
    </label>
  );
}

const NOTICE_TONE: Record<RunNotice["tone"], { className: string; icon: ReactNode }> = {
  added: {
    className: "bg-emerald-50 text-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100",
    icon: <CircleCheck className="size-4 shrink-0" aria-hidden />,
  },
  held: { className: "bg-muted text-foreground", icon: <Hourglass className="size-4 shrink-0" aria-hidden /> },
  error: { className: "bg-destructive/10 text-destructive", icon: <AlertCircle className="size-4 shrink-0" aria-hidden /> },
};

/** What the last bottle came to, with its Undo. The live region is always there, so each line is announced. */
export function RunNoticeLine({ notice, undoing, onUndo }: {
  notice: RunNotice | null;
  undoing: boolean;
  onUndo: (key: string) => void;
}) {
  const undoKey = notice?.undoKey;
  const tone = notice && NOTICE_TONE[notice.tone];
  return (
    <div className={cn("flex items-center gap-2 rounded-lg text-sm", tone && "py-1 pr-1 pl-3", tone?.className)}>
      <p role="status" className="flex min-w-0 flex-1 items-center gap-2">
        {tone?.icon}
        {/* A new node for each result: the same words again are then announced again. */}
        <span key={notice?.seq} className="line-clamp-2 min-w-0">
          {notice?.text}
        </span>
      </p>
      {undoKey && (
        <Button type="button" variant="outline" size="sm" disabled={undoing} onClick={() => onUndo(undoKey)}>
          <Undo2 aria-hidden /> {undoing ? "Undoing…" : "Undo"}
        </Button>
      )}
    </div>
  );
}

/** The count of the run, the way to its review, and why it has stopped when it has. */
export function InventoryRunBar({ inventory, onReview, onUndo }: {
  inventory: InventoryRun;
  onReview: () => void;
  onUndo: (key: string) => void;
}) {
  const { on, summary, waiting, limit, room, notice } = inventory;
  const shown = on || waiting.length > 0;
  const barRef = useRef<HTMLDivElement | null>(null);
  useToastsClearOf(barRef, shown);
  if (!shown) return null;
  const started = Object.values(summary).some((count) => count > 0);
  return (
    <div ref={barRef} className="space-y-2">
      <div className="flex min-h-11 items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium tabular-nums">{summary.added} added</p>
        {on && canSpeak() && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="pointer-coarse:min-w-11"
            aria-label="Say each result out loud"
            title="Say each result out loud"
            aria-pressed={inventory.aloud}
            onClick={() => inventory.setAloud(!inventory.aloud)}
          >
            {inventory.aloud ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />}
          </Button>
        )}
        {waiting.length > 0 ? (
          <Button type="button" variant={inventory.paused || !on ? "brand" : "outline"} size="sm" data-run-next onClick={onReview}>
            <ListChecks aria-hidden /> Review {waiting.length} waiting
          </Button>
        ) : (
          started && (
            // Not "Finish": that is what a polish has, a few lines down (#1039).
            <Button type="button" variant="outline" size="sm" data-run-next onClick={onReview}>
              End run
            </Button>
          )
        )}
      </div>
      {limit ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          <p className="min-w-0 flex-1">
            {limit.passed
              ? "You can take photos again."
              : `That's all the photos for this hour. Everything scanned so far is saved. You can carry on at about ${clockTime(limit.until)}.`}
          </p>
          {limit.passed && (
            <Button type="button" variant="outline" size="sm" className="text-foreground" onClick={inventory.carryOn}>
              Carry on
            </Button>
          )}
        </div>
      ) : room === "full" ? (
        <p role="alert" className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
          The shelf is full: it holds {SHELF_MAX_ENTRIES} bottles. Nothing was lost. To scan more, tap{" "}
          {waiting.length > 0 ? "Review" : "End run"}, then Done at the end.
        </p>
      ) : (
        on && <RunNoticeLine notice={notice} undoing={inventory.undoingKey !== null} onUndo={onUndo} />
      )}
      {!limit && room === "nearly" && (
        <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
          The shelf holds {SHELF_MAX_ENTRIES} bottles and is nearly full. The oldest finished ones will drop off
          this list. They stay in your collection, and bottles that wait for you are never dropped.
        </p>
      )}
    </div>
  );
}
