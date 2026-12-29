import { finishLabel, resolveShownFinishes, type Polish } from "swatchwatch-shared";

export { finishLabel } from "swatchwatch-shared";

/** A row's finishes in one line ("Shimmer · Glitter"), or null. "Guessed:" comes first: rows cut the line's end. */
export function finishLine(polish: Pick<Polish, "finish" | "finishes" | "detectedFinishes">): string | null {
  const { finishes, guessed } = resolveShownFinishes(polish);
  if (finishes.length === 0) return null;
  return `${guessed ? "Guessed: " : ""}${finishes.map(finishLabel).join(" · ")}`;
}
