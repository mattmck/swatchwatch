/**
 * What a status means for a polish, as both apps show and change it (#1088): the labels, who holds bottles, and
 * what a tap sends. The types and `isUntriedInventory` are in `types/inventory.ts`; the rules:
 * `docs/agents/inventory-and-wear.md`.
 */
import type { PolishStatus } from "../types/inventory";
import type { Polish } from "../types/polish";

export const POLISH_STATUS_LABELS: Record<PolishStatus, string> = {
  owned: "Owned",
  wishlist: "Wishlist",
  destash: "Destash",
  archived: "Archived",
};

/** True when the polish is in the user's collection. Ownership comes from `status`, never `quantity`. */
export function isOwnedPolish(polish: Pick<Polish, "status">): boolean {
  return polish.status === "owned";
}

/** Only these two lists hold bottles; a wishlist or archived polish holds none, whatever count it kept. */
export function holdsBottles(status: PolishStatus | null | undefined): boolean {
  return status === "owned" || status === "destash";
}

/** Bottles in the drawer. */
export function heldBottles(polish: Pick<Polish, "status" | "quantity">): number {
  return holdsBottles(polish.status) ? Math.max(0, polish.quantity ?? 0) : 0;
}

/** "1 bottle", "3 bottles". */
export const bottleCount = (count: number): string => `${count} ${count === 1 ? "bottle" : "bottles"}`;

/**
 * The fields a status change writes.
 *
 * - `owned` / `destash` (bottles you physically have) keep the bottle count between them, with at least one.
 *   A wishlist or archived polish holds no bottles, whatever count it kept: owning it again is one (#1039).
 *   Only the Undo of an archive brings the earlier count back.
 * - `wishlist` / `archived` leave `quantity` alone: it is ignored while the polish is not owned.
 */
export function statusChangePatch(
  polish: Pick<Polish, "status" | "quantity">,
  status: PolishStatus
): { status: PolishStatus; quantity?: number } {
  return holdsBottles(status) ? { status, quantity: heldBottles(polish) || 1 } : { status };
}

/**
 * The polish was on the wishlist or archived, which hold no bottles whatever count they kept, and is to be owned:
 * the form says that the count starts at one. Not for a polish that was on no list.
 */
export function startsWithOneBottle(before: PolishStatus | null | undefined, status: PolishStatus | null | undefined): boolean {
  return Boolean(before) && !holdsBottles(before) && holdsBottles(status);
}

/**
 * The bottle count a tap in Rapid Add sets, from the polish as it is now: the count on screen can be days old,
 * and counting from it would lower the count or miss a bottle. One in Destash is still there.
 */
export function shelfQuantity(
  current: { status?: string | null; quantity?: number | null },
  action: "add" | "bought_another"
): number {
  const held = holdsBottles(current.status as PolishStatus | null | undefined) ? Math.max(current.quantity ?? 1, 1) : 0;
  return action === "bought_another" ? held + 1 : Math.max(held, 1);
}
