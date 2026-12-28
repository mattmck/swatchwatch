import type { StoreFilterProduct } from "./types.js";
import { plainTitle, untypedShopFilter } from "./untyped-shops.js";

/**
 * BCB Lacquers (bcblacquers.com) uses no product types. Single bottles cost 13.75 or 10; duos,
 * quads and collections are named so and cost more.
 */
export const isBcbLacquersPolish = untypedShopFilter({ bottlePrices: [10, 13.75], shadeTitles: /^mini golf$/i });

/** Everything the shop puts around the name, in the order it is cut. */
const NOTES: readonly RegExp[] = [
  // "Hey, Stop Looking At My Books!: July Swatcher Showcase"
  /\s*:\s*[a-z]+\s+swatcher\s+showcase$/i,
  // "Easy Freezy - Situationship *SINGLE* - December"
  /\s+-\s+situationship\b.*$/i,
  // "Midnight Snowglobe- *MAGNETIC*", "Day 7 - *SOLAR*: Spirits ...", "Wet Spot – *TOPPER*"
  /\s*[-–]\s*\*[^*]+\*/g,
  // "... - THROWBACK", "... - GLOW IN THE DARK", "... - SHIMMAHS FB Group Custom"
  /\s+-\s+(?:throwback|glow\s+in\s+the\s+dark|[a-z]+\s+fb\s+group\s+custom)$/i,
  // "Day 9 - Grave Digger", "Day 1- In The Company Of Monsters", "Day 7: Spirits ..."
  /^day\s+\d+\s*[-:]\s*/i,
  // "Smut of the Month - March: A Happy Ending"
  /^smut\s+of\s+the\s+month\s+-\s+[a-z]+:\s*/i,
];

/** The shade name without its finish, series and showcase notes; null keeps the title. */
export function parseBcbLacquersTitle(product: StoreFilterProduct): string | null {
  const title = plainTitle(product);
  const name = NOTES.reduce((text, note) => text.replace(note, ""), title).trim();
  return name && name !== title ? name : null;
}
