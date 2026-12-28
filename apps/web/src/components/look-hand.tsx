import { PolishTip } from "@/components/polish-tip";
import { lookHand, type HandStep } from "@/lib/look-hand";
import { cn } from "@/lib/utils";

const SIZES = {
  xs: { hand: "gap-0.5", tip: "xs" },
  sm: { hand: "gap-1", tip: "sm" },
  md: { hand: "gap-1.5", tip: "md" },
  lg: { hand: "gap-2", tip: "lg" },
} as const;

interface LookHandProps {
  steps: readonly HandStep[];
  size?: keyof typeof SIZES;
  /** The skin-tone preview: the nails lie on a mat of this color, which changes nothing else. */
  backdrop?: string;
  className?: string;
}

/**
 * A look as it is worn: five painted nails, thumb to little finger, with the accent on the ring finger and
 * tips, blends and topper where they go. Decorative: the look's description and its steps say it in words.
 */
export function LookHand({ steps, size = "lg", backdrop, className }: LookHandProps) {
  return (
    <div
      aria-hidden
      data-testid={backdrop ? "skin-backdrop" : undefined}
      className={cn("flex w-fit shrink-0 items-end", SIZES[size].hand, backdrop && "rounded-2xl p-3", className)}
      style={backdrop ? { backgroundColor: backdrop } : undefined}
    >
      {lookHand(steps).map(({ topped, ...nail }, finger) => (
        <PolishTip key={finger} {...nail} paint={topped ? "glitter" : undefined} size={SIZES[size].tip} />
      ))}
    </div>
  );
}
