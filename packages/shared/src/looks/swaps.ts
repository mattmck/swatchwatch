/**
 * The polishes a user chose for steps of the recommended looks (#1045, #1088). They say what was chosen, not the
 * finished look, so they are put on again when catalog rows arrive. The web keeps them in the page's URL, by
 * the step's label; the Expo app in memory, by the step's place.
 */
import type { Polish } from "../types/polish";
import { applyStepSwap, type Look } from "./recommend";

export interface ChosenSwap {
  templateId: string;
  /** The step's place in `look`; -1 when it has no such step. */
  stepIn: (look: Look) => number;
  polishId: string;
}

/**
 * The recommended looks with the user's swaps on. The recommended polish becomes the first swap offered, also
 * when it is one to buy, so every swap can be undone; choosing it takes the swap off. A swap whose polish the user no
 * longer owns (`owned`, by shade id), or whose step the look does not have, changes nothing.
 */
export function withChosenSwaps(looks: readonly Look[], swaps: readonly ChosenSwap[], owned: ReadonlyMap<string, Polish>): Look[] {
  return looks.map((look) =>
    swaps.reduce((current, swap) => {
      if (swap.templateId !== look.templateId) return current;
      const index = swap.stepIn(look);
      const recommended = look.steps[index];
      const polish = owned.get(swap.polishId);
      if (!recommended || !polish || recommended.polish?.id === polish.id) return current;
      const next = applyStepSwap(current, index, polish);
      const alternatives = [...(recommended.polish ? [recommended.polish] : []), ...recommended.alternatives.filter((a) => a.id !== polish.id)];
      return { ...next, steps: next.steps.map((s, i) => (i === index ? { ...s, alternatives } : s)) };
    }, look)
  );
}
