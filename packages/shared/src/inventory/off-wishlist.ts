/**
 * Taking a polish off the wishlist, in words (#1043, #1088). What becomes of it is the API's to decide
 * (`docs/agents/inventory-and-wear.md`, "The ♡ switched off"); the apps ask, and say where it went.
 */
import type { PolishStatus } from "../types/inventory";
import type { Polish, PolishDetailKind } from "../types/polish";
import { bottleCount, heldBottles } from "./status";

const BACK_IN: Record<Exclude<PolishStatus, "wishlist">, string> = {
  owned: "Back in your collection",
  destash: "Back in Destash",
  archived: "Back in your archive",
};

/**
 * "Back in your collection, 3 bottles": where a polish is whose ♡ was switched off. With the count, because it
 * can be from months ago. Null when it is on no list now, and when it stayed on the wishlist.
 */
export function backWhereItWas(now: Pick<Polish, "status" | "quantity">): string | null {
  if (!now.status || now.status === "wishlist") return null;
  const held = heldBottles(now);
  return `${BACK_IN[now.status]}${held > 0 ? `, ${bottleCount(held)}` : ""}`;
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

/** "Your rating, notes and nail photo for it are deleted for good. Your mani log keeps the times you wore it." */
export function removalText(details: readonly PolishDetailKind[]): string {
  // The API said that there is something, and not what.
  if (details.length === 0) return "Everything you wrote on it is deleted for good, and your nail photo of it.";
  const names = details.flatMap((kind) => (kind === "worn" ? [] : [NAMES[kind]]));
  const listed = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return [
    listed && `Your ${listed} for it ${names.length > 1 || listed === "notes" || listed === "tags" ? "are" : "is"} deleted for good.`,
    details.includes("worn") && "Your mani log keeps the times you wore it.",
  ]
    .filter(Boolean)
    .join(" ");
}
