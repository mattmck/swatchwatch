import { paintFor, paintStyle, type Paint } from "@/lib/polish-paint";
import { cn } from "@/lib/utils";

const SIZES = {
  xs: "w-3.5",
  sm: "w-5",
  md: "w-8",
  lg: "w-11",
  xl: "w-16",
  fill: "w-full",
} as const;

interface PolishTipProps {
  /** The display hex; without one the tip is an empty outline. */
  hex?: string | null;
  finishes?: readonly string[];
  /** Overrides the paint `finishes` would give (the dashboard's rack has it ready). */
  paint?: Paint;
  /** Glitter in a clear base, with no color of its own. */
  topper?: boolean;
  size?: keyof typeof SIZES;
  className?: string;
}

/**
 * A polish, painted on a nail tip: its own color, with the finish as light on top. The one shape in
 * the app that is only ever used for a polish. Decorative: the name always stands beside it.
 */
export function PolishTip({ hex, finishes = [], paint, topper = false, size = "md", className }: PolishTipProps) {
  const color = topper ? null : hex;
  const look: Paint = topper ? "glitter" : (paint ?? paintFor(finishes));
  return (
    <span
      aria-hidden="true"
      data-paint={topper || color ? look : undefined}
      className={cn("polish-tip block aspect-[5/7] shrink-0", SIZES[size], (color || topper) && "polish-paint", className)}
      style={color ? paintStyle(color, look) : undefined}
    />
  );
}
