"use client";

import { BsArchiveFill, BsDashLg, BsPlusLg } from "react-icons/bs";
import { Button } from "@/components/ui/button";

interface QuantityControlsProps {
  /** Whether the polish is in the collection (`status === "owned"`); otherwise an Add button shows. */
  owned: boolean;
  /** The polish, for the names of the buttons: "Increase quantity of OPI Big Apple Red". */
  label?: string;
  quantity: number;
  onIncrement: () => void;
  onDecrement: () => void;
  onAdd: () => void;
  /** Disables every button (e.g. while a status change for the row is in flight). */
  disabled?: boolean;
  /** The add is waiting on the add-guard dupe check (#266): disable the button meanwhile. */
  addPending?: boolean;
  /** What is added, for a screen reader. */
  name?: string;
}

export function QuantityControls({
  owned,
  label,
  quantity,
  onIncrement,
  onDecrement,
  onAdd,
  disabled = false,
  addPending = false,
  name,
}: QuantityControlsProps) {
  const of = label ? ` of ${label}` : "";
  if (!owned) {
    return (
      <div className="flex justify-end sm:w-[88px] pointer-coarse:w-auto">
        <Button
          variant="outline"
          size="xs"
          className="min-w-[88px] pointer-coarse:h-11"
          aria-label={name && !addPending ? `Add to collection: ${name}` : undefined}
          title="Add to collection"
          onClick={onAdd}
          disabled={disabled || addPending}
          aria-busy={addPending || undefined}
        >
          {addPending ? (
            "Checking…"
          ) : (
            <>
              {/* On a phone the button has a line of its own. */}
              <span className="sm:hidden">Add to collection</span>
              <span className="hidden sm:inline">Add</span>
            </>
          )}
        </Button>
      </div>
    );
  }

  return (
    <div className="inline-flex w-[88px] items-center justify-between gap-1 pointer-coarse:w-auto pointer-coarse:gap-2">
      <Button
        variant="outline"
        size="icon-xs"
        className="pointer-coarse:size-11"
        onClick={onDecrement}
        disabled={disabled}
        aria-label={quantity <= 1 ? `Remove last bottle${of} (moves to Archived)` : `Decrease quantity${of}`}
        title={quantity <= 1 ? "Used up? Moves the polish to Archived" : undefined}
      >
        {quantity <= 1 ? (
          <BsArchiveFill className="h-3 w-3" aria-hidden="true" />
        ) : (
          <BsDashLg className="h-3 w-3" aria-hidden="true" />
        )}
      </Button>
      <span
        className="w-6 text-center text-sm tabular-nums"
        aria-live="polite"
        aria-atomic="true"
      >
        {quantity}
        <span className="sr-only"> {quantity === 1 ? "bottle" : "bottles"}</span>
      </span>
      <Button
        variant="outline"
        size="icon-xs"
        className="pointer-coarse:size-11"
        onClick={onIncrement}
        disabled={disabled}
        aria-label={`Increase quantity${of}`}
      >
        <BsPlusLg className="h-3 w-3" aria-hidden="true" />
      </Button>
    </div>
  );
}
