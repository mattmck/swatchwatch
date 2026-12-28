import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface ViewSwitchProps<T extends string> {
  options: readonly { value: T; label: ReactNode }[];
  value: T | null;
  onChange: (value: T) => void;
  /** What is switched; or `labelledBy`, when that is written beside it. */
  label?: string;
  labelledBy?: string;
  /** Take the whole width, shared evenly. */
  fill?: boolean;
  className?: string;
}

/**
 * One of a few views, lists or scopes, as one piece. For filters that can be combined, or that are one of
 * many, use `ToggleChip`.
 */
export function ViewSwitch<T extends string>({ options, value, onChange, label, labelledBy, fill = false, className }: ViewSwitchProps<T>) {
  return (
    <div
      role="group"
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn("flex rounded-lg border bg-muted p-1", fill ? "w-full" : "w-fit max-w-full", className)}
    >
      {options.map((option) => (
        <Button
          key={option.value}
          type="button"
          size="sm"
          variant={value === option.value ? "default" : "ghost"}
          aria-pressed={value === option.value}
          className={cn("pointer-coarse:min-w-11 max-sm:px-2 max-[359px]:h-auto max-[359px]:shrink max-[359px]:px-1 max-[359px]:text-xs max-[359px]:leading-tight max-[359px]:whitespace-normal", fill && "min-w-0 flex-1")}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );
}
