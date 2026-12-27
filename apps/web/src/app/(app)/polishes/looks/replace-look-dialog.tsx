"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import type { SavedLookReplaceOption } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MAX_SAVED_LOOKS, suggestedReplacement, type SavedLook } from "@/lib/looks-saved";
import { LookSwatchStrip } from "./look-card";

export interface ReplaceRequest {
  look: SavedLook;
  options: SavedLookReplaceOption[];
}

interface ReplaceLookDialogProps {
  /** The look that has no room, with the saved looks it could replace; null keeps the dialog closed. */
  request: ReplaceRequest | null;
  /** The saved looks, for their colors. */
  looks: readonly SavedLook[];
  onCancel: () => void;
  onReplace: (option: SavedLookReplaceOption) => Promise<void>;
}

/**
 * Asked when the account is full: which saved look makes room. The oldest is suggested, but never one
 * with a share link, and nothing is removed until the user says so.
 */
export function ReplaceLookDialog({ request, looks, onCancel, onReplace }: ReplaceLookDialogProps) {
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        {request && <ReplaceLookBody request={request} looks={looks} onCancel={onCancel} onReplace={onReplace} />}
      </DialogContent>
    </Dialog>
  );
}

function ReplaceLookBody({ request, looks, onCancel, onReplace }: ReplaceLookDialogProps & { request: ReplaceRequest }) {
  const { look, options } = request;
  const [chosenId, setChosenId] = useState(() => suggestedReplacement(options));
  const [busy, setBusy] = useState(false);
  const emptySteps = look.steps.filter((step) => !step.shadeId).length;
  const chosen = options.find((o) => o.id === chosenId) ?? null;

  return (
    <>
      <DialogHeader>
        <DialogTitle>Make room for {look.name}?</DialogTitle>
        <DialogDescription>
          You have {options.length} saved looks, and your account keeps {MAX_SAVED_LOOKS}. Choose the one to replace. Nothing is
          removed until you tap Replace.
          {emptySteps > 0 && ` ${look.name} has ${emptySteps} step${emptySteps === 1 ? "" : "s"} without a polish.`}
        </DialogDescription>
      </DialogHeader>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-sm font-medium">Replace (oldest first)</legend>
        <div className="max-h-[45vh] space-y-1 overflow-y-auto rounded-lg border border-border p-1">
          {options.map((option) => {
            const steps = looks.find((l) => l.id === option.id)?.steps;
            return (
              <label
                key={option.id}
                className="flex min-h-11 items-center gap-3 rounded-md px-2 py-1.5 text-sm has-checked:bg-primary/10 has-focus-visible:ring-2 has-focus-visible:ring-ring/60"
              >
                <input
                  type="radio"
                  name="replace-look"
                  className="size-4 shrink-0 accent-primary outline-none"
                  checked={option.id === chosenId}
                  onChange={() => setChosenId(option.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{option.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Saved {new Date(option.savedAt).toLocaleDateString(undefined, { dateStyle: "medium" })}
                    {option.shared && " · has a share link, which would stop working"}
                  </span>
                </span>
                {steps && <LookSwatchStrip steps={steps} className="h-6 w-16 shrink-0 rounded-md" />}
              </label>
            );
          })}
        </div>
      </fieldset>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          disabled={!chosen}
          aria-disabled={busy}
          onClick={() => {
            if (!chosen || busy) return;
            setBusy(true);
            void onReplace(chosen).finally(() => setBusy(false));
          }}
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {chosen?.shared ? "Replace and end its link" : "Replace"}
        </Button>
      </DialogFooter>
    </>
  );
}
