import type { ReactNode } from "react";
import { resolveShownFinishes } from "swatchwatch-shared";
import { Badge } from "@/components/ui/badge";
import { resolveFinishLabel, type FinishTypeLike } from "@/lib/finish-options";
import { cn } from "@/lib/utils";

interface FinishBadgesProps {
  /** Polish-like row; `finishes` wins, then the legacy `finish`, then what the AI read from the photo. */
  polish: { finish?: string | null; finishes?: readonly string[] | null; detectedFinishes?: readonly string[] | null };
  /**
   * Reference finish rows (from `useReferenceData()`); their `displayName` is used as the label,
   * falling back to a capitalized finish name when a finish is not listed.
   */
  finishTypes?: readonly FinishTypeLike[] | null;
  /** Max badges to render before collapsing the rest into a "+N" badge. */
  max?: number;
  /** Rendered when the polish has no finishes. Defaults to nothing. */
  empty?: ReactNode;
  className?: string;
  badgeClassName?: string;
}

/**
 * Renders one badge per finish (multi-finish shades show several), without a color of its own: on
 * these pages color means the polish. The finish itself is painted on the tip (`PolishTip`),
 * falling back to the legacy single `finish` for older payloads. Finishes guessed from the photo
 * have a dashed edge, like a guessed color, and say so.
 */
export function FinishBadges({ polish, finishTypes, max, empty = null, className, badgeClassName }: FinishBadgesProps) {
  const { finishes, guessed } = resolveShownFinishes(polish);
  const labelFor = (name: string) => resolveFinishLabel(name, finishTypes);
  if (finishes.length === 0) return <>{empty}</>;

  const visible = typeof max === "number" && max > 0 ? finishes.slice(0, max) : finishes;
  const hidden = finishes.slice(visible.length);

  return (
    <span
      className={cn("inline-flex flex-wrap items-center gap-1", className)}
      title={guessed ? "Guessed from the photo" : undefined}
    >
      {visible.map((finish) => (
        <Badge
          key={finish}
          variant={guessed ? "outline" : "secondary"}
          className={cn(guessed && "border-dashed border-muted-foreground/60", badgeClassName)}
        >
          {labelFor(finish)}
        </Badge>
      ))}
      {hidden.length > 0 && (
        <Badge
          variant="outline"
          className={badgeClassName}
          title={hidden.map(labelFor).join(", ")}
        >
          +{hidden.length}
        </Badge>
      )}
      {guessed && <span className="sr-only">guessed from the photo</span>}
    </span>
  );
}
