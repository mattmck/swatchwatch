"use client";

import { Thermometer } from "lucide-react";
import { isThermal, matchesWhen, THERMAL_WORDS, twoColors, type Polish } from "swatchwatch-shared";
import { useUserFeatures } from "@/lib/use-user-features";
import { cn } from "@/lib/utils";

/** The mark on a thermal, beside its name (#1070): from its finishes alone, so also before its second color is labeled. */
export function ThermalMark({ polish, className }: { polish: Pick<Polish, "finish" | "finishes">; className?: string }) {
  const { multiColor } = useUserFeatures();
  if (!multiColor || !isThermal(polish)) return null;
  return (
    <span title={THERMAL_WORDS} className={cn("ml-1 inline-flex shrink-0 align-[-0.125em] text-muted-foreground", className)}>
      <Thermometer aria-hidden className="size-4" />
      <span className="sr-only">, {THERMAL_WORDS}</span>
    </span>
  );
}

/** "Matches when warm", on a polish that a search by color found by its second color. */
export function MatchesWhen({
  polish,
  className,
}: {
  polish: Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "extraColors" | "colorDistanceRole">;
  className?: string;
}) {
  const { multiColor } = useUserFeatures();
  if (!multiColor || !polish.colorDistanceRole || !twoColors(polish)) return null;
  return <span className={cn("block text-xs text-muted-foreground", className)}>{matchesWhen(polish.colorDistanceRole)}</span>;
}
