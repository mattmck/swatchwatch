/**
 * A change of status in words, and its Undo (#1133). The four statuses are neighbours in one small menu, and going
 * back is not the same: a polish that comes out of the wishlist or the archive starts at one bottle and has no
 * place. So each change says where the polish went, and its Undo puts back exactly what there was: the status, the
 * bottles and the place. The rules: `docs/agents/inventory-and-wear.md`, "Undo of a change of status".
 */
import type { PolishStatus } from "../types/inventory";
import type { Polish } from "../types/polish";
import { backWhereItWas } from "./off-wishlist";
import type { SentPolishChange } from "./polish-write";
import { bottleCount, heldBottles, holdsBottles } from "./status";

type Before = Pick<Polish, "status" | "quantity">;
type Now = Pick<Polish, "brand" | "name" | "status" | "quantity">;

const PLACES: Record<Exclude<PolishStatus, "archived">, string> = {
  owned: "your collection",
  wishlist: "your wishlist",
  destash: "Destash",
};

/** How the change was made. `offWishlist`: the ♡ was switched off, and the API decided where the polish went. */
export interface StatusChangeKind {
  offWishlist?: boolean;
}

/** "Moved to your wishlist", with the polish and the bottles it has now: what a change of status says after it. */
export function statusChangeText(
  before: Before,
  now: Now,
  { offWishlist = false }: StatusChangeKind = {}
): { title: string; description: string } {
  const label = `${now.brand} ${now.name}`;
  if (offWishlist) {
    const back = backWhereItWas(now);
    return back === null
      ? { title: "Removed from your wishlist", description: label }
      : { title: back, description: `${label} is off your wishlist, with everything on it.` };
  }
  if (!now.status) return { title: "Removed from your list", description: label };
  if (now.status === "archived") return { title: "Archived", description: label };
  return {
    title: `${before.status ? "Moved" : "Added"} to ${PLACES[now.status]}`,
    description: holdsBottles(now.status) ? `${label}, ${bottleCount(heldBottles(now))}` : label,
  };
}

/**
 * What puts a polish back that a change of status took from `before` to `now`. Send it only while the polish is
 * still as that change left it (`isPolishUnchanged`), with `expected`; null when nothing was changed.
 *
 * - **From the collection, Destash or the archive to the wishlist:** the API remembers where it was, with the
 *   bottles and the place, and switching the ♡ off puts it back there.
 * - **Archived out of the collection or Destash:** the archive's own Undo, which takes its reason away too.
 * - **Between the collection and Destash:** the place stays on the polish, so the status and the count are enough.
 * - **Out of the wishlist or the archive:** back there with the count that was kept. `undoAdd`: the API is not to
 *   take it for a new move, so what it remembers from before stays.
 * - **The ♡ switched off:** the polish goes on the wishlist again, and the API remembers again where it was.
 * - **On no list before:** it goes; nothing of the user's own can be on it, or it would have been changed since.
 */
export function undoOfStatusChange(
  before: Before,
  now: Before,
  { offWishlist = false }: StatusChangeKind = {}
): SentPolishChange | null {
  const [from, to] = [before.status ?? null, now.status ?? null];
  if (from === to) return null;
  if (from === null) return { kind: "remove" };
  const back = { status: from, quantity: before.quantity ?? 0 };
  if (offWishlist) return { kind: "update", patch: back };
  if (to === "wishlist") return { kind: "off-wishlist" };
  if (to === "archived" && holdsBottles(from)) return { kind: "update", patch: { ...back, undoArchive: true } };
  return { kind: "update", patch: holdsBottles(from) ? back : { ...back, undoAdd: true } };
}

/** What the Undo says when the polish is back: "Back in your collection, 3 bottles". */
export function statusUndoneText(now: Now): { title: string; description: string } {
  return {
    title: backWhereItWas(now) ?? (now.status === "wishlist" ? "Back on your wishlist" : "No longer on your list"),
    description: `${now.brand} ${now.name}`,
  };
}

/** The polish was changed after the move, here or somewhere else, so its Undo changed nothing. */
export const statusNotUndoneText = (now: Pick<Polish, "brand" | "name">): { title: string; description: string } => ({
  title: `${now.brand} ${now.name} was not moved back`,
  description: "It was changed after you moved it, so Undo left it as it is.",
});
