/**
 * What the app says after adding a polish by hand, from what the API answered (`saved`), never from what
 * was asked (web: `savedMessage` in `lib/manual-add-form.ts`; the add rule: `docs/agents/inventory-and-wear.md`).
 */
import type { Polish, PolishCreateResponse, PolishSaved, PolishStatus } from "swatchwatch-shared";
import { namedPolish } from "./manual-add";
import { heldBottles } from "./status";

/** `saved` of a create's answer. An API from before it had none still says whose the polish is. */
export function savedOf(created: Polish & Partial<Pick<PolishCreateResponse, "saved">>): PolishSaved {
  return created.saved ?? { as: created.ownSubmitted ? "private" : "catalog", alreadyHeld: false };
}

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

export const bottlesText = (count: number) => `${count} ${count === 1 ? "bottle" : "bottles"}`;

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
  const label = `${polish.brand} ${polish.name}`;
  const count = polish.quantity ? bottlesText(polish.quantity) : null;
  if (options.savedEarlier) {
    return { title: "Saved earlier", text: savedEarlierText(polish) };
  }
  if (saved.movedFrom) {
    const held = heldBottles(polish);
    return {
      title: movedTitle(saved.movedFrom),
      text: `${label} ${WHERE[polish.status ?? "owned"]}.${held > 0 ? ` You have ${bottlesText(held)} of it.` : ""}`,
    };
  }
  if (saved.anotherBottle) {
    return { title: "Another bottle added", text: `${label} was in your collection already. You now have ${count}. What you had written on it was kept.` };
  }
  if (saved.alreadyHeld && polish.status === "owned") {
    if (options.asked !== "owned") {
      // The API never takes a polish out of the collection because it was named again.
      return {
        title: "Already in your collection",
        text: `${label} stays in your collection${count ? ` with ${count}` : ""}: it was not moved to your ${LIST[options.asked]}, and no bottle was added. To move it, open the polish.`,
      };
    }
    return options.repeated
      ? { title: "In your collection", text: `${label} is in your collection${count ? ` with ${count}` : ""}. An earlier try may have saved it, so this one added nothing twice.` }
      : { title: "You had this polish already", text: `${label} is in your collection${count ? ` with ${count}` : ""}. No bottle was added. If one is missing, open the polish to add it.` };
  }
  const where = `${label} ${WHERE[polish.status ?? "owned"]}.`;
  if (saved.alreadyHeld) return { title: options.repeated ? "Saved" : "You had this polish already", text: `${where} Nothing was added twice.` };
  return saved.as === "private"
    ? { title: "Saved as your own polish", text: `${where} The catalog doesn't have it, so only you can see it.` }
    : { title: "Added from the catalog", text: `${where} The catalog has this polish, so its name, color and finish are the catalog's, not the ones you typed.` };
}
