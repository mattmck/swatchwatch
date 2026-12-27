"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useBackToClose } from "@/hooks/use-back-to-close";

export interface ConfirmQuestion {
  title: string;
  /** What is lost, in plain words. */
  text: string;
  confirm: string;
  /** The safe answer; Escape, Back and a tap outside mean the same. */
  cancel: string;
}

interface ConfirmDialogProps {
  /** Null keeps it closed. */
  question: ConfirmQuestion | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** A question before something is lost, in the app's own style instead of the browser's box. */
export function ConfirmDialog({ question, onConfirm, onCancel }: ConfirmDialogProps) {
  useBackToClose(question !== null, () => {
    onCancel();
    return true;
  });
  return (
    <Dialog open={question !== null} onOpenChange={(open) => !open && onCancel()}>
      <DialogContent
        className="sm:max-w-sm"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          // Enter must not lose anything: by default the first button would have the focus.
          event.preventDefault();
          (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-safe-answer]")?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{question?.title}</DialogTitle>
          <DialogDescription>{question?.text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="destructive" onClick={onConfirm}>
            {question?.confirm}
          </Button>
          <Button type="button" data-safe-answer onClick={onCancel}>
            {question?.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
