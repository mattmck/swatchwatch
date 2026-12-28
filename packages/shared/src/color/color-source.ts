import type { Polish } from "../types/polish";
import { resolveDisplayHexDetailed } from "./hex-reconciliation";

/**
 * Who says that a polish has this color (#1039).
 * - `brand`: the brand's or a shop's own value in the catalog.
 * - `you`: the user picked it, for a polish that is only theirs.
 * - `photo`: measured from a picture.
 * - `name`: a guess from the color name.
 */
export type ColorSource = "brand" | "you" | "photo" | "name";

/** In a sentence, after the color: "#C2185B, from the brand". The words both apps use. */
export const COLOR_SOURCE_TEXT: Readonly<Record<ColorSource, string>> = Object.freeze({
  brand: "from the brand",
  you: "picked by you",
  photo: "measured from a photo",
  name: "guessed from the name",
});

type WithColors = Pick<Polish, "vendorHex" | "detectedHex" | "nameHex" | "ownSubmitted">;

/**
 * `vendorHex` is the brand's color on a catalog polish only. On a private polish of the caller's
 * (`ownSubmitted`) no brand said anything: it is what they picked in the form or on the create card.
 */
const vendorSource = (polish: Pick<WithColors, "ownSubmitted">): ColorSource => (polish.ownSubmitted ? "you" : "brand");

/** Where the color shown for the polish (`resolveDisplayHex`) comes from; null when it has none. */
export function displayColorSource(polish: WithColors): ColorSource | null {
  const { source } = resolveDisplayHexDetailed(polish);
  if (source === "none") return null;
  if (source === "vendor") return vendorSource(polish);
  return source === "detected" ? "photo" : "name";
}

/** Every color known of the polish with its source, best first. The guess from the name counts only when it is all there is. */
export function knownColors(polish: WithColors): { hex: string; source: ColorSource }[] {
  const measured: { hex: string; source: ColorSource }[] = [
    ...(polish.vendorHex ? [{ hex: polish.vendorHex, source: vendorSource(polish) }] : []),
    ...(polish.detectedHex ? [{ hex: polish.detectedHex, source: "photo" as const }] : []),
  ];
  if (measured.length > 0 || !polish.nameHex) return measured;
  return [{ hex: polish.nameHex, source: "name" }];
}
