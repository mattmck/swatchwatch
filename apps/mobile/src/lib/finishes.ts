import { resolveShownFinishes, type Polish } from "swatchwatch-shared";

/** "holographic" → "Holographic" (web: `finishLabel`). */
export function finishLabel(finish: string): string {
  return finish ? finish.charAt(0).toUpperCase() + finish.slice(1) : "";
}

/** A row's finishes in one line ("Shimmer · Glitter"), or null; finishes read from the photo say they are guessed. */
export function finishLine(polish: Pick<Polish, "finish" | "finishes" | "detectedFinishes">): string | null {
  const { finishes, guessed } = resolveShownFinishes(polish);
  if (finishes.length === 0) return null;
  return `${finishes.map(finishLabel).join(" · ")}${guessed ? " (guessed)" : ""}`;
}
