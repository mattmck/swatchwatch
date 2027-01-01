import type { CatalogMatchOffer, Polish, PrivateMatchDifference } from "swatchwatch-shared";
import { describeHexColor, shownCollection } from "swatchwatch-shared";

type Described = Pick<CatalogMatchOffer, "brand" | "name" | "finishes" | "collection" | "displayHex">;

/**
 * What the user will see change when their private polish becomes the catalog's, one sentence each;
 * finishes are passed as their display names. Two colors are shown side by
 * side and named there; a sentence says when two that differ have one name, and when one would be lost.
 */
export function catalogMatchChanges(
  mine: Pick<Polish, "brand" | "name" | "collection"> & { finishes: readonly string[]; displayHex: string | null },
  catalog: Described
): string[] {
  const changes: string[] = [];
  const compare = (what: string, before: string, after: string) => {
    if (before.trim() === after.trim()) return;
    if (!before.trim()) changes.push(`${what} becomes ${after}.`);
    else if (!after.trim()) changes.push(`${what} ${before} goes: the catalog has none.`);
    else changes.push(`${what} changes from ${before} to ${after}.`);
  };
  compare("The brand", mine.brand, catalog.brand);
  compare("The name", mine.name, catalog.name);
  compare("The finish", mine.finishes.join(", "), catalog.finishes.join(", "));
  compare("The collection", mine.collection ?? "", shownCollection(catalog) ?? "");
  if (mine.displayHex && !catalog.displayHex) changes.push("Your color goes: the catalog has none for it yet.");
  if (mine.displayHex && catalog.displayHex && mine.displayHex.toLowerCase() !== catalog.displayHex.toLowerCase()) {
    const word = describeHexColor(catalog.displayHex);
    if (word === describeHexColor(mine.displayHex)) changes.push(`The color becomes a slightly different ${word}.`);
  }
  return changes;
}

const DIFFERENCE_TEXT: Record<PrivateMatchDifference, string> = {
  finish: "the finishes differ",
  collection: "the collections differ",
  vendor_code: "the vendor codes differ",
  color_differs: "the colors are clearly different",
  holder_declined: "a holder said “No thanks” to the catalog’s polish",
};

/** Why an admin should look twice at an exact match, or null when nothing speaks against it. */
export function describeDifferences(differences: readonly PrivateMatchDifference[]): string | null {
  if (differences.length === 0) return null;
  const text = differences.map((difference) => DIFFERENCE_TEXT[difference]).join(", ");
  return `Look first: ${text}.`;
}
