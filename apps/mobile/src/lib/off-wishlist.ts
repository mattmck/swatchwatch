/**
 * Taking a polish off the wishlist (#1043, #1051). What becomes of it is the API's to decide, from the
 * polish as it is (`docs/agents/inventory-and-wear.md`, "The ♡ switched off"): one that was somewhere
 * before the wishlist goes back there with its bottles; one that was nowhere is removed, and when it holds
 * something of the user's own only after they were asked. The app asks, and says where it went.
 */
import {
  expectationOf,
  type Polish,
  type PolishDetailKind,
  type PolishExpectation,
  type PolishHasDetailsResponse,
  type PolishStatus,
} from "swatchwatch-shared";
import { conflictBody, outcomeUnknown } from "./collection-writes";
import { SIGNED_OUT, type ChangePolish } from "./polish-write";
import { bottlesText } from "./saved-message";
import { heldBottles } from "./status";
import { outdatedMessage } from "./status-change";

export type OffWishlist =
  | { kind: "cancelled" }
  /** Off the wishlist: on no list now, or back where it was; `message` says which. */
  | { kind: "off"; polish: Polish; message: string }
  /** It was not on the wishlist any more, so nothing was sent. */
  | { kind: "outdated"; polish: Polish; message: string };

const BACK_IN: Record<Exclude<PolishStatus, "wishlist">, string> = {
  owned: "Back in your collection",
  destash: "Back in Destash",
  archived: "Back in your archive",
};

/** Where a polish went. With the count, because that can be from months ago. */
export function offWishlistMessage(now: Pick<Polish, "name" | "status" | "quantity">): string {
  if (!now.status || now.status === "wishlist") return "Removed from your wishlist.";
  const held = heldBottles(now);
  return `${BACK_IN[now.status]}${held > 0 ? `, ${bottlesText(held)}` : ""}. ${now.name} is off your wishlist, with everything on it.`;
}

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

/** "Your notes and nail photo for it are deleted for good. Your mani log keeps the times you wore it." (web: `removalText`) */
export function removalText(details: readonly PolishDetailKind[]): string {
  const names = details.flatMap((kind) => (kind === "worn" ? [] : [NAMES[kind]]));
  // The API said that there is something, and not what.
  if (details.length === 0) return "Everything you wrote on it is deleted for good, and your nail photo of it.";
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [
    listed && `Your ${listed} for it ${names.length > 1 || listed === "notes" || listed === "tags" ? "are" : "is"} deleted for good.`,
    details.includes("worn") && "Your mani log keeps the times you wore it.",
  ]
    .filter(Boolean)
    .join(" ");
}

const sameAs = (now: Polish, asked: PolishExpectation) => JSON.stringify(expectationOf(now)) === JSON.stringify(asked);

export function createOffWishlist(api: { changePolish: ChangePolish; session: () => () => boolean }) {
  /** Polishes whose removal got no answer: it may have been carried out. */
  const unanswered = new Map<string, () => boolean>();

  /** Rejects when the polish could not be read (nothing was sent) or the answer was lost and could not be looked up. */
  async function takeOffWishlist(
    id: string,
    /** `again`: the polish was changed somewhere else since the user last said yes. */
    ask: (polish: Polish, details: readonly PolishDetailKind[], again: boolean) => Promise<boolean>,
  ): Promise<OffWishlist> {
    const sameSession = api.session();
    /** The polish the user said yes about. The API changes `updatedAt` with everything on it, its nail photo included. */
    let agreed: PolishExpectation | null = null;
    for (;;) {
      const sent: { polish?: Polish } = {};
      try {
        const { polish, wrote } = await api.changePolish(id, (now) => {
          if (now.status !== "wishlist") return { kind: "nothing" };
          sent.polish = now;
          // A yes was about the polish as it was then, so it is sent only with that as the condition. Changed since,
          // here or by the time the request arrives, the API is to say again what would go.
          return { kind: "off-wishlist", confirmed: agreed !== null && sameAs(now, agreed) };
        });
        const wentThroughBefore = unanswered.get(id)?.() ?? false;
        unanswered.delete(id);
        return wrote || wentThroughBefore || !polish.status
          ? { kind: "off", polish, message: offWishlistMessage(polish) }
          : { kind: "outdated", polish, message: outdatedMessage(polish) };
      } catch (error) {
        if (outcomeUnknown(error) && sent.polish && sameSession()) unanswered.set(id, sameSession);
        const refused = conflictBody<PolishHasDetailsResponse>(error, "polish_has_details");
        if (!refused || !sent.polish) throw error;
        // Asked outside the change, which others wait for.
        if (!(await ask(sent.polish, refused.details ?? [], agreed !== null))) return { kind: "cancelled" };
        if (!sameSession()) throw new Error(SIGNED_OUT);
        agreed = expectationOf(sent.polish);
      }
    }
  }

  /** `clear`: sign-out. */
  return { takeOffWishlist, clear: () => unanswered.clear() };
}
