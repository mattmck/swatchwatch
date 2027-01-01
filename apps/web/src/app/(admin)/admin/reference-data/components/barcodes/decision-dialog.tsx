"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { loadErrorMessage } from "@/lib/offline";

/**
 * Asks before a decision about a code and carries it out. A refusal stays in the dialog with the
 * server's reason; closing it then reports `failed`, so the page can load what is true now.
 */
export function DecisionDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  ready = true,
  onConfirm,
  onClose,
  children,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  /** False while there is nothing to confirm yet. */
  ready?: boolean;
  onConfirm: () => Promise<void>;
  onClose: (outcome: "done" | "cancelled" | "failed") => void;
  children?: ReactNode;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setSaving(true);
    setError(null);
    try {
      await onConfirm();
    } catch (reason: unknown) {
      setError(loadErrorMessage(reason, "This could not be saved. Try again."));
      setSaving(false);
      return;
    }
    onClose("done");
  }

  /** False while it saves: it stays then. */
  function close(): boolean {
    if (saving) return false;
    onClose(error ? "failed" : "cancelled");
    return true;
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()} onBack={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="pr-8 leading-tight">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={close}>
            Cancel
          </Button>
          <Button type="button" variant={destructive ? "destructive" : "default"} disabled={!ready || saving} onClick={() => void confirm()}>
            <span className="min-w-0 truncate">{saving ? "Saving…" : confirmLabel}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
