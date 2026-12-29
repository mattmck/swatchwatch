import type { Polish, PolishDetailKind } from "swatchwatch-shared";

/** Asks whether a polish may go with what the user has on it. */
export type RemovalQuestion = (polish: Pick<Polish, "brand" | "name">, details: readonly PolishDetailKind[]) => Promise<boolean>;

/** Set by the one `RemovalQuestionDialog` of the app pages. */
let asker: RemovalQuestion | null = null;

/** Returns the way to stop answering. */
export function answerRemovalsWith(question: RemovalQuestion): () => void {
  asker = question;
  return () => {
    if (asker === question) asker = null;
  };
}

/** Where nobody can be asked, the answer is no. */
export const askBeforeRemoval: RemovalQuestion = async (polish, details) => (asker ? asker(polish, details) : false);

const NAMES: Record<Exclude<PolishDetailKind, "worn">, string> = {
  rating: "rating",
  notes: "notes",
  tags: "tags",
  size: "size",
  price: "price",
  dates: "purchase date",
  tried: "tried date",
  photo: "nail photo",
};

/** "Your rating, notes and nail photo for it are deleted for good. Your mani log keeps the times you wore it." */
export function removalText(details: readonly PolishDetailKind[]): string {
  const names = details.flatMap((kind) => (kind === "worn" ? [] : [NAMES[kind]]));
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [
    listed && `Your ${listed} for it ${names.length > 1 || listed === "notes" || listed === "tags" ? "are" : "is"} deleted for good.`,
    details.includes("worn") && "Your mani log keeps the times you wore it.",
  ]
    .filter(Boolean)
    .join(" ");
}
