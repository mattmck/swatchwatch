import type { Polish } from "../types/polish";
import { CANONICAL_FINISHES } from "./finishes";

/**
 * Names of a shop's own lists that ingestion stored as a shade's collection or old single finish
 * ("Mooncat · all-products", #1132). They stay stored, because ingestion recognizes a shade by them; they are
 * only not shown. Lower case with hyphens, as `handleOf` writes a name. Add a list here when a brand's tags
 * bring a new one; a real collection ("danse-macabre", "best-of-friends") never belongs here.
 */
const SHOP_LISTS = [
  // Everything there is.
  "all", "all-polish", "all-polishes", "all-products", "everything", "shop", "shop-all", "nail-polish", "nail-polishes",
  // What is new, sells or is on offer.
  "best-seller", "best-sellers", "bestseller", "bestsellers", "clearance", "coming-soon", "new", "new-arrivals", "sale",
  "trending", "trending-now", "whats-new",
  // What is going or gone: Holo Taco's "retirement", Mooncat's "dearly-departed" (tagged status:discontinued).
  "dearly-departed", "discontinued", "last-chance", "retired", "retirement", "soon-retiring",
  // Parts of the shop.
  "accessories", "bundles", "essentials", "nail-tool", "nail-tools",
] as const;

/** Spellings of a finish that are not in `CANONICAL_FINISHES`; plurals are found by `isFinishWord`. */
const FINISH_SPELLINGS = [
  "chrome", "cream", "creamy", "crellies", "crushed-holo", "crushed-holographic", "crushedholo", "flakie", "gitd",
  "glow-in-the-dark", "holo", "holo-finish", "holo-flake", "holo-glitter", "holographic-glitter", "iridescent", "jellies",
  "linear-holo", "linearholo", "micro-holo", "microholo", "scattered-holo", "scatteredholo",
] as const;

const SHOP_LIST_SET: ReadonlySet<string> = new Set(SHOP_LISTS);
const FINISH_WORD_SET: ReadonlySet<string> = new Set([...CANONICAL_FINISHES, ...FINISH_SPELLINGS]);

/** "What's New", "whats_new" and "whats-new" are one name. */
function handleOf(name: string): string {
  return name.trim().toLowerCase().replace(/['’]/g, "").replace(/[\s_-]+/g, "-");
}

function isFinishWord(handle: string): boolean {
  return FINISH_WORD_SET.has(handle) || (handle.endsWith("s") && FINISH_WORD_SET.has(handle.slice(0, -1)));
}

/** True when `name` is one of a shop's own lists ("all-products", "Best Sellers"), not a finish or a collection. */
export function isShopList(name: string | null | undefined): boolean {
  return Boolean(name) && SHOP_LIST_SET.has(handleOf(name!));
}

/**
 * The collection to show for a polish, or null for none: not a shop's list, and not a finish used as one
 * ("Holo Taco · chrome"). What a user typed on their own private polish is shown as they typed it. Wherever a
 * collection is shown; forms and requests keep `polish.collection`.
 */
export function shownCollection(polish: Pick<Polish, "ownSubmitted"> & { collection?: string | null }): string | null {
  const name = polish.collection?.trim();
  if (!name) return null;
  if (polish.ownSubmitted) return name;
  return isShopList(name) || isFinishWord(handleOf(name)) ? null : name;
}
