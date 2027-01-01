/**
 * What the app says after adding a polish by hand, from what the API answered (`saved`), never from what
 * was asked. Which case it is, is shared with the web (`savedCase`); the words are the app's. The add rule:
 * `docs/agents/inventory-and-wear.md`.
 */
import {
  bottleCount as bottlesText,
  heldBottles,
  savedCase,
  savedOf,
  type Polish,
  type PolishCreateResponse,
  type PolishSaved,
  type PolishStatus,
} from "swatchwatch-shared";
import { namedPolish } from "./manual-add";

export { bottleCount as bottlesText, savedOf } from "swatchwatch-shared";

/**
 * A scan saves one polish: when an earlier try got through and its answer was lost, the API answers the next
 * try with that polish, whatever is sent now. True when this try named another one, which was not saved.
 * `unanswered`: the polishes the scan's tries named that got no answer (`namedPolish`). When this name is one
 * of them, only another one of them tells: the catalog can spell this very polish in its own way.
 */
export function isEarlierTry(created: PolishCreateResponse, asked: Pick<Polish, "brand" | "name">, unanswered: ReadonlySet<string>): boolean {
  const { alreadyHeld, anotherBottle, movedFrom } = savedOf(created);
  const name = namedPolish(asked);
  const got = namedPolish(created);
  const isAnother = got !== name && (unanswered.has(name) ? unanswered.has(got) : unanswered.size > 0);
  return isAnother && alreadyHeld && !anotherBottle && !movedFrom;
}

/** What is said then, under "Saved earlier". */
export const savedEarlierText = ({ brand, name, ownSubmitted }: Pick<Polish, "brand" | "name" | "ownSubmitted">): string =>
  `Your first try did get through: this scan is saved as ${brand} ${name}. What you changed since was not saved. ${ownSubmitted ? "Open the polish to edit it." : "Open the polish to see it."}`;

const LIST: Record<PolishStatus, string> = { owned: "collection", wishlist: "wishlist", destash: "destash list", archived: "archive" };

/** "Moved from your wishlist". */
export const movedTitle = (from: PolishStatus): string => `Moved from your ${LIST[from]}`;

const WHERE: Record<PolishStatus, string> = {
  owned: "is in your collection",
  wishlist: "is on your wishlist",
  destash: "is marked for destash",
  archived: "is archived",
};

export function savedMessage(
  polish: Pick<Polish, "brand" | "name" | "status" | "quantity" | "ownSubmitted">,
  saved: PolishSaved,
  /**
   * `repeated`: an earlier try of the same add got no answer, so this one was sent with `retry`.
   * `savedEarlier`: an earlier try of the scan, under another name, turned out to be saved; a scan saves one
   * polish, so nothing of this try was.
   */
  options: { asked: PolishStatus; repeated: boolean; savedEarlier?: boolean },
): { title: string; text: string } {
  if (options.savedEarlier) return { title: "Saved earlier", text: savedEarlierText(polish) };
  const label = `${polish.brand} ${polish.name}`;
  const where = `${label} ${WHERE[polish.status ?? "owned"]}.`;
  const held = heldBottles({ status: polish.status ?? "owned", quantity: polish.quantity });
  const withBottles = held > 0 ? ` with ${bottlesText(held)}` : "";

  const what = savedCase(polish, saved, options);
  switch (what.kind) {
    case "private":
      return { title: "Saved as your own polish", text: `${where} The catalog doesn't have it, so only you can see it.` };
    case "catalog":
      return { title: "Added from the catalog", text: `${where} The catalog has this polish, so its name, color and finish are the catalog's, not the ones you typed.` };
    case "moved":
      return { title: movedTitle(what.from), text: `${where}${held > 0 ? ` You have ${bottlesText(held)} of it.` : ""}` };
    case "stayed-owned":
      return {
        title: "Already in your collection",
        text: `${label} stays in your collection${withBottles}: it was not moved to your ${LIST[what.asked]}, and no bottle was added. To move it, open the polish.`,
      };
    case "another-bottle":
      return { title: "Another bottle added", text: `${label} was in your collection already. You now have ${bottlesText(held)}. What you had written on it was kept.` };
    case "owned-before":
      return options.repeated
        ? { title: "In your collection", text: `${label} is in your collection${withBottles}. An earlier try may have saved it, so this one added nothing twice.` }
        : { title: "You had this polish already", text: `${label} is in your collection${withBottles}. No bottle was added. If one is missing, open the polish to add it.` };
    case "listed-before":
      return { title: options.repeated ? "Saved" : "You had this polish already", text: `${where} Nothing was added twice.` };
  }
}
