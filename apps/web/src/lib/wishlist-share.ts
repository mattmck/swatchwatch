import { describeHexColor, type PublicWishlistItem } from "swatchwatch-shared";

/**
 * Pure helpers for the shareable wishlist (#268): the owner's share dialog and the public `/w` page.
 *
 * The web app is a static export (`output: "export"`), so the public page cannot have a dynamic
 * `/w/[token]` segment; the token travels as `/w/?token=…`, like `/polishes/detail?id=`.
 */

/** Shape of a valid share token: 43 base64url chars (32 bytes). Mirrors the server check. */
const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Read the share token from the page's query string; null when absent or malformed. */
export function readShareToken(params: { get(name: string): string | null } | null | undefined): string | null {
  const raw = params?.get("token")?.trim() ?? "";
  return SHARE_TOKEN_PATTERN.test(raw) ? raw : null;
}

/** Public page heading: the owner's chosen name, or a generic title. */
export function publicWishlistTitle(displayName: string | null | undefined): string {
  const name = displayName?.trim();
  return name ? `${name}'s wishlist` : "A SwatchWatch wishlist";
}

/** "3 polishes", or "Showing 500 of 734 polishes, by brand" when the API cut the list. */
export function publicWishlistCount(shown: number, total: number): string {
  if (total > shown) return `Showing ${shown} of ${total} polishes, by brand`;
  return `${shown} ${shown === 1 ? "polish" : "polishes"}`;
}

/** A color for people who don't read hex codes: "Pale pink", "Dark blue". */
export function sharedColorName(hex: string | null): string {
  if (!hex) return "Color not known";
  const words = describeHexColor(hex);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the pages say under a shared polish, as `swatchLabel` does in the app: a guess and a topper are named. */
export function sharedColorWords({ hex, estimated, topper }: Pick<PublicWishlistItem, "hex" | "estimated" | "topper">): string {
  if (topper) return "Topper, no color of its own";
  return hex && estimated ? `${sharedColorName(hex)}, guessed from the name` : sharedColorName(hex);
}

/** Short privacy note shown in the owner's share dialog. */
export function wishlistSharePrivacyNote(visibleCount: number, hiddenCount: number): string {
  const items = `${visibleCount} ${visibleCount === 1 ? "polish" : "polishes"}`;
  const hidden =
    hiddenCount > 0
      ? ` ${hiddenCount} ${hiddenCount === 1 ? "polish you added that isn't" : "polishes you added that aren't"} in the shared catalog yet ${hiddenCount === 1 ? "stays" : "stay"} hidden.`
      : "";
  return (
    `Anyone with the link can see the brand, shade, finish, color and catalog picture of the ${items} on your wishlist, ` +
    "plus the display name you choose. They can't see your email, notes, prices, quantities or the " +
    `rest of your collection.${hidden} Search engines are asked not to index the page. ` +
    "Replace or turn off the link at any time; the old link stops working immediately."
  );
}
