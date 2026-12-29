"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";
import { selectionText, type Selection } from "swatchwatch-shared";
import { Button } from "@/components/ui/button";

/**
 * The bar of select mode (#1117): how many are ticked, what can be done with them (`children`, buttons), and the
 * way out. It sticks to the bottom of the list, above the phone's navigation bar; `globals.css` keeps the
 * row in focus clear of it, and moves the toasts to the top meanwhile. It knows nothing about what the actions do. On a
 * phone two of them have a row of their own. `note` says why one cannot be used yet.
 */
export function SelectionBar({
  selection,
  onClear,
  onDone,
  note,
  children,
}: {
  selection: Selection;
  onClear: () => void;
  onDone: () => void;
  note?: ReactNode;
  children: ReactNode;
}) {
  const none = selection.ids.length === 0;
  return (
    <section
      aria-label="Selected polishes"
      data-selection-bar
      data-toasts-on-top
      className="sticky bottom-[calc(var(--bottom-covered)+0.5rem)] z-20 flex flex-wrap items-center gap-2 rounded-2xl border border-foreground/20 bg-card p-2 pl-4 shadow-float"
    >
      <p role="status" className="min-w-0 flex-1 text-sm font-semibold tabular-nums">
        {none ? "Tick the polishes" : selectionText(selection)}
      </p>
      {!none && (
        <Button type="button" variant="ghost" size="sm" className="px-2" onClick={onClear}>
          Clear
        </Button>
      )}
      <div className="flex items-center gap-2 max-sm:has-[>:nth-child(2)]:order-1 max-sm:has-[>:nth-child(2)]:w-full max-sm:has-[>:nth-child(2)]:pr-2 max-sm:has-[>:nth-child(2)]:[&>*]:flex-1">
        {children}
      </div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Stop selecting" title="Stop selecting" onClick={onDone}>
        <X aria-hidden="true" />
      </Button>
      {note}
    </section>
  );
}

/** The box of one row, or of the whole page. The label around it makes a finger's worth of target. */
export function SelectBox({
  label,
  checked,
  mixed = false,
  disabled = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  /** Some of what it stands for is ticked. */
  mixed?: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label className="relative z-10 flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50 pointer-coarse:size-11">
      <input
        type="checkbox"
        ref={(box) => {
          if (box) box.indeterminate = mixed;
        }}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-label={label}
        className="size-5 cursor-[inherit] accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      />
    </label>
  );
}
