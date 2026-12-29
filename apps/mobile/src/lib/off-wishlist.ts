/**
 * Taking a polish off the wishlist (#1043, #1051). What becomes of it is the API's to decide, from the
 * polish as it is (`docs/agents/inventory-and-wear.md`, "The ♡ switched off"): one that was somewhere
 * before the wishlist goes back there with its bottles; one that was nowhere is removed, and when it holds
 * something of the user's own only after they were asked. The app asks, and says where it went.
 */
import {
  backWhereItWas,
  conflictBody,
  expectationOf,
  outcomeUnknown,
  type Polish,
  type PolishDetailKind,
  type PolishExpectation,
  type PolishHasDetailsResponse,
} from "swatchwatch-shared";
import { SIGNED_OUT, type ChangePolish } from "./polish-write";
import { outdatedMessage } from "./status-change";
import type { StatusMove } from "./status-undo";

export { removalText } from "swatchwatch-shared";

export type OffWishlist =
  | { kind: "cancelled" }
  /**
   * Off the wishlist: on no list now, or back where it was; `message` says which. `move` is for the Undo; none when
   * the user was asked, because what was deleted then does not come back, nor when it was off already.
   */
  | { kind: "off"; polish: Polish; message: string; move: StatusMove | null }
  /** It was not on the wishlist any more, so nothing was sent. */
  | { kind: "outdated"; polish: Polish; message: string };

/** Where a polish went. With the count, because that can be from months ago. */
export function offWishlistMessage(now: Pick<Polish, "name" | "status" | "quantity">): string {
  const place = backWhereItWas(now);
  return place === null ? "Removed from your wishlist." : `${place}. ${now.name} is off your wishlist, with everything on it.`;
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
        const { polish, wrote, before } = await api.changePolish(id, (now) => {
          if (now.status !== "wishlist") return { kind: "nothing" };
          sent.polish = now;
          // A yes was about the polish as it was then, so it is sent only with that as the condition. Changed since,
          // here or by the time the request arrives, the API is to say again what would go.
          return { kind: "off-wishlist", confirmed: agreed !== null && sameAs(now, agreed) };
        });
        const wentThroughBefore = unanswered.get(id)?.() ?? false;
        unanswered.delete(id);
        return wrote || wentThroughBefore || !polish.status
          ? { kind: "off", polish, message: offWishlistMessage(polish), move: wrote && !agreed ? { before, now: polish, offWishlist: true } : null }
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
