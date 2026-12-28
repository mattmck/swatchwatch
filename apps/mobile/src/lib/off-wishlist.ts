/**
 * "Remove from wishlist" (#1071). What becomes of the polish is the API's to decide, from the polish as it is
 * (`docs/agents/inventory-and-wear.md`, "The ♡ switched off"): one that was somewhere before the wishlist goes
 * back there with its bottles; one that was nowhere is removed, and when it holds something of the user's own
 * only after they were asked. The app asks, and says where it went.
 */
import type { Polish, PolishDeleteRequest, PolishDeleteResponse, PolishDetailKind, PolishHasDetailsResponse, PolishStatus } from "swatchwatch-shared";

const BACK_IN: Record<Exclude<PolishStatus, "wishlist">, string> = {
  owned: "Back in your collection",
  destash: "Back in Destash",
  archived: "Back in your archive",
};

/** Where a polish went. With the count, because that can be from months ago. */
export function offWishlistMessage(now: Pick<Polish, "name" | "status" | "quantity">): string {
  if (!now.status || now.status === "wishlist") return "Removed from your wishlist.";
  const held = now.status === "archived" ? 0 : (now.quantity ?? 0);
  const bottles = held > 0 ? `, ${held} ${held === 1 ? "bottle" : "bottles"}` : "";
  return `${BACK_IN[now.status]}${bottles}. ${now.name} is off your wishlist, with everything on it.`;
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

/** What the API will not delete without a question; null for any other failure. */
function detailsInTheWay(error: unknown): readonly PolishDetailKind[] | null {
  const { status, body } = (error ?? {}) as { status?: number; body?: Partial<PolishHasDetailsResponse> | null };
  return status === 409 && body?.code === "polish_has_details" ? (body.details ?? []) : null;
}

/** Null when the user was asked and kept it. Any other refusal is thrown, for the screen to show as it is. */
export async function takeOffWishlist(
  id: string,
  remove: (id: string, request: PolishDeleteRequest) => Promise<PolishDeleteResponse>,
  ask: (details: readonly PolishDetailKind[]) => Promise<boolean>,
): Promise<PolishDeleteResponse | null> {
  try {
    return await remove(id, { offWishlist: true });
  } catch (error) {
    const details = detailsInTheWay(error);
    if (!details) throw error;
    return (await ask(details)) ? remove(id, { offWishlist: true, confirmed: true }) : null;
  }
}
