import type { Polish, PolishDetailKind } from "swatchwatch-shared";

export { removalText } from "swatchwatch-shared";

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
