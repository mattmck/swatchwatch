"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { SOURCE_RUN_DEFAULTS, type AdminSourceListItem, type IngestionSourceName } from "swatchwatch-shared";
import { runIngestionJob, setAdminSourceEnabled, updateAdminSourcePermission } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ingestionRunConfirmation } from "@/lib/admin-jobs";
import { bringIntoView } from "@/lib/bring-into-view";
import { sourceLabel } from "@/lib/source-groups";
import {
  SOURCE_BULK_ACTIONS,
  SOURCE_BULK_LABELS,
  bulkResultText,
  planSourceBulk,
  type SourceBulkAction,
  type SourceBulkPlan,
} from "@/lib/sources-bulk";
import { SOURCE_PANEL_CLASS } from "./sites-table";

const DONE_WORD: Record<SourceBulkAction, string> = {
  run: "queued",
  "turn-on": "turned on",
  "turn-off": "turned off",
  "images-on": "now allow images",
  "images-off": "now allow no images",
};

function confirmText(action: SourceBulkAction, count: number): string {
  const sources = `${count} source${count === 1 ? "" : "s"}`;
  switch (action) {
    case "run":
      return (
        ingestionRunConfirmation({
          sources: count,
          bulk: true,
          detectHex: SOURCE_RUN_DEFAULTS.detectHexFromImage === true,
          overwriteHex: SOURCE_RUN_DEFAULTS.overwriteDetectedHex === true,
        }) ?? `Queue ${sources}?`
      );
    case "turn-on":
      return `Turn on ${sources}? Each has an OK on record or needs none.`;
    case "turn-off":
      return `Turn off ${sources}? Their listings stop counting for buy links and prices until they are turned on again. Shades and images stay.`;
    case "images-on":
      return `Allow images for ${sources}? Later runs save their pictures.`;
    case "images-off":
      return `Stop allowing images for ${sources}? Later runs save no pictures from them.`;
  }
}

function failureText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "the request failed";
}

/**
 * Side panel for the ticked sources: one action carried out on each in turn. It takes the place
 * of the single-source panel while any row is ticked. A source the action does not fit is
 * skipped and named before the admin confirms; nothing is turned on without an OK on record.
 */
export function BulkPanel({
  selected,
  onClear,
  onChange,
  onRefresh,
}: {
  selected: AdminSourceListItem[];
  onClear: () => void;
  onChange: (source: AdminSourceListItem) => void;
  /** Reload the list: a queued run changes a source's last job, which no response here carries. */
  onRefresh: () => void;
}) {
  const [pending, setPending] = useState<{ action: SourceBulkAction; plan: SourceBulkPlan } | null>(null);
  const [progress, setProgress] = useState<{ action: SourceBulkAction; done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<Array<{ name: string; message: string }>>([]);

  const carryOut = async (action: SourceBulkAction, sources: AdminSourceListItem[]) => {
    setPending(null);
    setFailures([]);
    setProgress({ action, done: 0, total: sources.length });
    const failed: Array<{ name: string; message: string }> = [];
    // One at a time: a queue of requests the admin can follow, and no burst against the API.
    for (const [index, source] of sources.entries()) {
      try {
        if (action === "run") {
          await runIngestionJob({ source: source.name as IngestionSourceName, ...SOURCE_RUN_DEFAULTS });
        } else if (action === "turn-on" || action === "turn-off") {
          onChange((await setAdminSourceEnabled(source.dataSourceId, { enabled: action === "turn-on" })).source);
        } else {
          onChange((await updateAdminSourcePermission(source.dataSourceId, { action: "images", imagesGranted: action === "images-on" })).source);
        }
      } catch (err) {
        failed.push({ name: sourceLabel(source), message: failureText(err) });
      }
      setProgress({ action, done: index + 1, total: sources.length });
    }
    setProgress(null);
    setFailures(failed);
    const text = bulkResultText(DONE_WORD[action], sources.length - failed.length, failed.length);
    if (failed.length > 0) toast.error(text);
    else toast.success(text);
    if (action === "run") onRefresh();
  };

  const busy = progress !== null;

  return (
    <aside ref={bringIntoView} aria-label="Selected sources" className={SOURCE_PANEL_CLASS}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{selected.length} selected</h3>
          <p className="text-xs text-muted-foreground">One action, carried out on each in turn.</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Clear selection" disabled={busy} onClick={onClear}>
          <X />
        </Button>
      </div>

      <ul className="max-h-40 space-y-0.5 overflow-y-auto border-t pt-3 text-muted-foreground">
        {selected.map((s) => (
          <li key={s.dataSourceId} className="truncate">{sourceLabel(s)}</li>
        ))}
      </ul>

      <div className="flex flex-col gap-2 border-t pt-3">
        {SOURCE_BULK_ACTIONS.map((action) => {
          const plan = planSourceBulk(action, selected);
          return (
            <Button
              key={action}
              size="sm"
              variant={action === "run" ? "default" : "outline"}
              className="justify-between"
              disabled={busy || plan.apply.length === 0}
              onClick={() => setPending({ action, plan })}
            >
              <span>{SOURCE_BULK_LABELS[action]}</span>
              <span className="tabular-nums opacity-70">{plan.apply.length} of {selected.length}</span>
            </Button>
          );
        })}
      </div>

      {progress && (
        <p role="status" className="text-muted-foreground">
          {SOURCE_BULK_LABELS[progress.action]}: {progress.done} of {progress.total}…
        </p>
      )}

      {failures.length > 0 && (
        <div role="alert" className="space-y-1 border-t pt-3 text-destructive">
          <p className="font-medium">{failures.length} failed</p>
          <ul className="space-y-0.5">
            {failures.map((f) => (
              <li key={f.name}>{f.name}: {f.message}</li>
            ))}
          </ul>
        </div>
      )}

      <Dialog open={pending !== null} onOpenChange={(open) => !open && setPending(null)}>
        <DialogContent>
          {pending && (
            <>
              <DialogHeader>
                <DialogTitle>{SOURCE_BULK_LABELS[pending.action]}: {pending.plan.apply.length} of {selected.length} selected</DialogTitle>
                <DialogDescription>{confirmText(pending.action, pending.plan.apply.length)}</DialogDescription>
              </DialogHeader>
              {pending.plan.skipped.length > 0 && (
                <div className="text-sm">
                  <p className="font-medium">Left alone ({pending.plan.skipped.length})</p>
                  <ul className="max-h-40 space-y-0.5 overflow-y-auto text-muted-foreground">
                    {pending.plan.skipped.map(({ source, reason }) => (
                      <li key={source.dataSourceId}>{sourceLabel(source)} {reason}</li>
                    ))}
                  </ul>
                </div>
              )}
              <DialogFooter>
                <Button variant="outline" onClick={() => setPending(null)}>Cancel</Button>
                <Button
                  variant={pending.action === "turn-off" ? "destructive" : "default"}
                  onClick={() => void carryOut(pending.action, pending.plan.apply)}
                >
                  {SOURCE_BULK_LABELS[pending.action]}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </aside>
  );
}
