import { describeHexColor, describeTwoColors, twoColors, type HexLabelImage, type Polish, type ThermalState } from "swatchwatch-shared";
import { ColorPins, type ColorPin } from "@/components/hex-sampler";
import { PolishTip } from "@/components/polish-tip";
import { cn } from "@/lib/utils";
import type { ThermalDraft } from "@/lib/thermal-label";

export const STATE_LABELS: Record<ThermalState, string> = { cold: "Cold", warm: "Warm" };

export function capitalize(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The points of a draft that were picked on one picture. */
export function pinsOn(draft: ThermalDraft, imageId: string): ColorPin[] {
  return (["cold", "warm"] as const).flatMap((state) => {
    const pick = draft[state];
    return pick?.samplePoint && pick.imageId === imageId
      ? [{ x: pick.samplePoint.x, y: pick.samplePoint.y, label: STATE_LABELS[state], hex: pick.hex }]
      : [];
  });
}

/** One color, flat and large, with its state and its name in words. */
export function StateColor({ state, hex, className }: { state: ThermalState; hex: string | null; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div
        className={cn("h-20 rounded-md border", !hex && "border-dashed bg-muted")}
        style={hex ? { backgroundColor: hex } : undefined}
        aria-hidden
      />
      <p className="mt-1 text-sm font-medium">{STATE_LABELS[state]}</p>
      <p className="text-sm text-muted-foreground">
        {hex ? (
          <>
            {capitalize(describeHexColor(hex))} <span className="font-mono text-xs">{hex}</span>
          </>
        ) : (
          "Not picked yet"
        )}
      </p>
    </div>
  );
}

/** The picture a color was picked from, with every point picked on it. */
export function MarkedPicture({ image, draft, alt }: { image: HexLabelImage; draft: ThermalDraft; alt: string }) {
  return (
    <div className="flex justify-center rounded-lg border bg-muted p-2">
      <div className="relative inline-block max-w-full">
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed proxy URL in a static export */}
        <img src={image.url} alt={alt} className="block h-auto max-h-[45vh] w-auto max-w-full" />
        <ColorPins pins={pinsOn(draft, image.imageId)} />
      </div>
    </div>
  );
}

/** The polish as users see it, from the largest swatch of the app to the smallest, also while `multiColor` is off. */
export function AsUsersSeeIt({
  polish,
}: {
  polish: Pick<Polish, "finishes" | "extraColors"> & { displayHex: string };
}) {
  const colors = twoColors({ vendorHex: polish.displayHex, extraColors: polish.extraColors });
  return (
    <div className="flex items-end gap-3" data-testid="as-users-see-it">
      {(["xl", "lg", "md", "sm", "xs"] as const).map((size, index) => (
        <PolishTip
          key={size}
          hex={polish.displayHex}
          finishes={polish.finishes}
          colors={colors}
          size={size}
          label={index === 0 && colors ? describeTwoColors(colors) : undefined}
        />
      ))}
      {colors ? null : <span className="text-sm text-muted-foreground">One color</span>}
    </div>
  );
}
