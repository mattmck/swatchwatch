"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { backSteps } from "@/lib/back-step";

export interface ConfirmOptions {
  /** The question, naming the thing it is about. */
  title: string;
  /** What will change, in one or two sentences. */
  description: string;
  /** More to check before answering, e.g. the two accounts of a merge. */
  details?: ReactNode;
  /** The action's own verb ("Delete sample"), never "OK". */
  confirmLabel: string;
  /** The "no" button, "Cancel" unless that could be read as the action itself. */
  cancelLabel?: string;
  /** Red button: the action deletes something, or cannot be undone. */
  destructive?: boolean;
}

/**
 * Asks before an action, inside the page. Use it instead of `window.confirm`, which an embedded
 * browser pane or a "block more dialogs" choice answers "no" to without showing anything, so the
 * button looks dead.
 *
 * Render `dialog` once, then `if (!(await confirm({ … }))) return;`. Closing the dialog, or leaving
 * the page, answers "no".
 */
export function useConfirm(): { confirm: (options: ConfirmOptions) => Promise<boolean>; dialog: ReactNode } {
  const [open, setOpen] = useState(false);
  // Kept while the dialog closes, so its text does not vanish before it does.
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const settle = useRef<((answer: boolean) => void) | null>(null);

  const answer = useCallback((value: boolean) => {
    const settled = settle.current;
    settle.current = null;
    setOpen(false);
    // Whoever asked may go to another page next, which the closing dialog's step back would call off.
    if (settled) backSteps.whenClosed(() => settled(value));
  }, []);

  useEffect(() => () => settle.current?.(false), []);

  const confirm = useCallback((next: ConfirmOptions) => {
    settle.current?.(false);
    setOptions(next);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      settle.current = resolve;
    });
  }, []);

  const dialog = (
    <Dialog open={open} onOpenChange={(next) => !next && answer(false)}>
      {options && (
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{options.title}</DialogTitle>
            <DialogDescription className="whitespace-pre-line">{options.description}</DialogDescription>
          </DialogHeader>
          {options.details}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => answer(false)}>
              {options.cancelLabel ?? "Cancel"}
            </Button>
            <Button type="button" variant={options.destructive ? "destructive" : "default"} onClick={() => answer(true)}>
              {options.confirmLabel}
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  );

  return { confirm, dialog };
}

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

/**
 * The question a form asks before what was typed in it is lost, also when Back is what would lose it
 * (`Dialog`'s `onBack`), which a promise of `useConfirm` cannot wait for.
 */
export function ConfirmDialog({ question, onConfirm, onCancel }: ConfirmDialogProps) {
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
          <Button type="button" variant="outline" data-safe-answer onClick={onCancel}>
            {question?.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
