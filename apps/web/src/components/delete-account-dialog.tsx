"use client";

import { useId, useState } from "react";
import { ACCOUNT_DELETE_CONFIRMATION, ACCOUNT_DELETE_IDENTITY_NOTE, deletedWithAccount } from "swatchwatch-shared";
import { CollectionExportButtons, EXPORT_CONTENTS_NOTE } from "@/components/collection-export-menu";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { accountDeleteErrorMessage, isDeleteConfirmationTyped } from "@/lib/account-deletion";
import { useUserFeatures } from "@/lib/use-user-features";

interface DeleteAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Sends the delete request. Rejects when the API refuses or fails. */
  onDelete: () => Promise<void>;
  /** Called once the API has confirmed the delete. */
  onDeleted: () => void;
}

/**
 * The two confirmations in front of `DELETE /api/account` (#539): first what will be deleted, then
 * typing the confirmation word. Nothing is sent until the second step is submitted, and the dialog
 * cannot be closed while the request is in flight.
 */
export function DeleteAccountDialog({ open, onOpenChange, onDelete, onDeleted }: DeleteAccountDialogProps) {
  const { storagePlaces } = useUserFeatures();
  const [step, setStep] = useState<"warn" | "type">("warn");
  const [typed, setTyped] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();
  const canDelete = isDeleteConfirmationTyped(typed) && !deleting;

  function handleOpenChange(next: boolean) {
    if (deleting) return;
    if (!next) {
      setStep("warn");
      setTyped("");
      setError(null);
    }
    onOpenChange(next);
  }

  async function submit() {
    if (!canDelete) return;
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
    } catch (err) {
      setError(accountDeleteErrorMessage(err));
      setDeleting(false);
      return;
    }
    onDeleted();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      onBack={() => {
        handleOpenChange(false);
        return !deleting;
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={!deleting} data-testid="delete-account-dialog">
        {step === "warn" ? (
          <>
            <DialogHeader>
              <DialogTitle>Delete your account?</DialogTitle>
              <DialogDescription>
                This permanently deletes everything you have saved in SwatchWatch. It cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {deletedWithAccount({ storagePlaces }).map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Keep a copy first?</p>
              <p className="text-sm text-muted-foreground">{EXPORT_CONTENTS_NOTE}</p>
              <CollectionExportButtons />
            </div>
            <p className="text-sm text-muted-foreground">{ACCOUNT_DELETE_IDENTITY_NOTE}</p>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={() => setStep("type")}>
                Continue
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <DialogHeader>
              <DialogTitle>Type {ACCOUNT_DELETE_CONFIRMATION} to confirm</DialogTitle>
              <DialogDescription>
                Your account and everything in it will be deleted straight away. It cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <label htmlFor={inputId} className="text-sm font-medium">
                Type {ACCOUNT_DELETE_CONFIRMATION}
              </label>
              <Input
                id={inputId}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                disabled={deleting}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
              />
            </div>
            {error && (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)} disabled={deleting}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={!canDelete}>
                {deleting ? "Deleting…" : "Delete my account"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
