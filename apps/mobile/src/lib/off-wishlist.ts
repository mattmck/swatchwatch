/**
 * Taking a polish off the wishlist without destroying anything of the user's (#1043; the web's rule is
 * #1039). The polish's row is what holds their notes, rating and photo, so it is decided from the row as
 * it is now, not from what is on screen:
 *
 * - one the user had before goes to Archived, with everything on it;
 * - one with details, which would go with it, is asked about, and the question names them;
 * - only a bare one is removed without a question.
 */
import type { Polish } from "swatchwatch-shared";
import type { ChangePolish } from "./polish-write";
import { outdatedMessage } from "./status-change";

export type OffWishlist =
  | { kind: "cancelled" }
  | { kind: "removed"; polish: Polish }
  /** Back in Archived, with everything on it. */
  | { kind: "archived"; polish: Polish }
  /** It was not on the wishlist any more, so nothing was sent. */
  | { kind: "outdated"; polish: Polish; message: string };

/**
 * Whether the user had the polish before they wanted it (again). A row made for the wishlist starts without
 * bottles; one that was archived keeps its count, and the mani log its wears.
 */
function wasHeld(polish: Polish): boolean {
  return (polish.quantity ?? 0) > 0 || (polish.wearCount ?? 0) > 0 || Boolean(polish.lastWornAt);
}

/** What goes with the row, in the words of the question. */
function detailsOn(polish: Polish, hasPhoto: boolean): string[] {
  return [
    polish.rating ? "rating" : null,
    polish.notes ? "notes" : null,
    polish.tags?.length ? "tags" : null,
    polish.size ? "size" : null,
    polish.purchasePrice != null ? "price" : null,
    polish.purchaseDate ? "purchase date" : null,
    polish.expirationDate ? "expiration date" : null,
    polish.triedAt ? "tried date" : null,
    hasPhoto ? "nail photo" : null,
  ].filter((detail) => detail !== null);
}

/** "Your rating, notes and nail photo for it go too. This can't be undone." */
export function removalWarning(details: readonly string[]): string {
  const list = details.length === 1 ? details[0] : `${details.slice(0, -1).join(", ")} and ${details.at(-1)}`;
  return `Your ${list} for it ${details.length === 1 && !/s$/.test(list) ? "goes" : "go"} too. This can't be undone.`;
}

export function createOffWishlist(api: { changePolish: ChangePolish; hasPhoto: (inventoryItemId: string) => Promise<boolean> }) {
  /** Rejects when the polish or its photo could not be looked at: then nothing was sent. */
  return async function takeOffWishlist(id: string, ask: (polish: Polish, details: string[]) => Promise<boolean>): Promise<OffWishlist> {
    const agreed = new Set<string>();
    for (;;) {
      let question: string[] | null = null;
      const { polish, wrote } = await api.changePolish(id, async (now, { wasArchived }) => {
        if (now.status !== "wishlist") return { kind: "nothing" };
        if (wasArchived || wasHeld(now)) return { kind: "write", patch: { status: "archived" } };
        const details = detailsOn(now, now.inventoryItemId ? await api.hasPhoto(now.inventoryItemId) : false);
        if (details.every((detail) => agreed.has(detail))) return { kind: "remove", confirmed: details.length > 0 };
        question = details;
        return { kind: "nothing" };
      });
      if (question === null) {
        if (!polish.status) return { kind: "removed", polish };
        return wrote ? { kind: "archived", polish } : { kind: "outdated", polish, message: outdatedMessage(polish) };
      }
      // Asked outside the change, which others wait for; what is there is then looked at again.
      if (!(await ask(polish, question))) return { kind: "cancelled" };
      for (const detail of question as string[]) agreed.add(detail);
    }
  };
}
