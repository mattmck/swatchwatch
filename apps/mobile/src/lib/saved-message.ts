/**
 * What the app says after adding a polish by hand, from what the API answered (`saved`), never from what
 * was asked (web: `savedMessage` in `lib/manual-add-form.ts`; the add rule: `docs/agents/inventory-and-wear.md`).
 */
import type { Polish, PolishCreateResponse, PolishSaved, PolishStatus } from "swatchwatch-shared";

/** `saved` of a create's answer. An API from before it had none still says whose the polish is. */
export function savedOf(created: Polish & Partial<Pick<PolishCreateResponse, "saved">>): PolishSaved {
  return created.saved ?? { as: created.ownSubmitted ? "private" : "catalog", alreadyHeld: false };
}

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
    return {
      title: "Saved earlier",
      text: `Your first try did get through: this scan is saved as ${label}. What you changed since was not saved. ${polish.ownSubmitted ? "Open the polish to edit it." : "Open the polish to see it."}`,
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
        text: `${label} stays in your collection${count ? ` with ${count}` : ""}: it was not moved to your ${options.asked === "destash" ? "destash list" : "wishlist"}, and no bottle was added. To move it, open the polish.`,
      };
    }
    return options.repeated
      ? { title: "In your collection", text: `${label} is in your collection${count ? ` with ${count}` : ""}. An earlier try may have saved it, so this one added nothing twice.` }
      : { title: "Added to your collection", text: `${label} was on one of your lists. It is in your collection now${count ? ` with ${count}` : ""}.` };
  }
  const where = `${label} ${WHERE[polish.status ?? "owned"]}.`;
  if (saved.alreadyHeld) return { title: options.repeated ? "Saved" : "You had this polish already", text: `${where} Nothing was added twice.` };
  return saved.as === "private"
    ? { title: "Saved as your own polish", text: `${where} The catalog doesn't have it, so only you can see it.` }
    : { title: "Added from the catalog", text: `${where} The catalog has this polish, so its name, color and finish are the catalog's, not the ones you typed.` };
}
