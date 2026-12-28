import type { CSSProperties } from "react";
import { isEstimatedDisplayHex, resolvePolishFinishes, stepsByPlacement, type LookStepRole, type Polish } from "swatchwatch-shared";

/** What the drawing needs of a step: a recommended look's, or a saved one's, which has only its color. */
export interface HandStep {
  role: LookStepRole;
  label: string;
  hex: string;
  polish?: Polish | null;
}

export interface HandNail {
  hex: string;
  finishes: readonly string[];
  estimated: boolean;
  /** A topper lies over the color. */
  topped: boolean;
  /** Tips and blends, painted over the color. */
  art?: CSSProperties;
}

/** Thumb to little finger; an accent goes where "How to apply it" says: ring, middle, index. */
const FINGERS = 5;
const ACCENT_FINGERS = [3, 2, 1];

/** French tips, as wide as the nail with a round lower edge. The free edge of the drawn tip is up. */
function tipsArt(hex: string): CSSProperties {
  return {
    backgroundImage: `radial-gradient(ellipse 85% 80% at 50% 120%, transparent 97%, ${hex} 100%)`,
    backgroundSize: "100% 42%",
    backgroundRepeat: "no-repeat",
  };
}

/** The base melting into the colors sponged over it, up to the free edge; a cloud lies over the blend. */
function fadeArt(fades: readonly string[], clouds: readonly string[]): CSSProperties {
  const stops = fades.map((hex, index) => `${hex} ${Math.round(30 + (60 * (index + 1)) / fades.length)}%`);
  return {
    backgroundImage: [
      ...clouds.map((hex) => `radial-gradient(circle at 32% 48%, ${hex}, transparent 42%)`),
      ...(stops.length > 0 ? [`linear-gradient(to top, transparent 20%, ${stops.join(", ")})`] : []),
    ].join(", "),
  };
}

/** The five nails of one hand as the look's words and "How to apply it" have them (`stepsByPlacement`). */
export function lookHand(steps: readonly HandStep[]): HandNail[] {
  const { base, nail, tips, fade, cloud, topper } = stepsByPlacement(steps);
  const most = base[0] ?? steps[0];
  if (!most) return [];
  const paint = (step: HandStep, art?: CSSProperties): HandNail => ({
    hex: step.hex,
    finishes: step.polish ? resolvePolishFinishes(step.polish) : [],
    estimated: Boolean(step.polish && isEstimatedDisplayHex(step.polish)),
    topped: topper.length > 0,
    art,
  });
  const art = fade.length + cloud.length > 0 ? fadeArt(fade.map((s) => s.hex), cloud.map((s) => s.hex)) : tips[0] && tipsArt(tips[0].hex);
  const accents = new Map(nail.slice(0, ACCENT_FINGERS.length).map((step, index) => [ACCENT_FINGERS[index], step]));
  return Array.from({ length: FINGERS }, (_, finger) => {
    const accent = accents.get(finger);
    return accent ? paint(accent) : paint(most, art);
  });
}
