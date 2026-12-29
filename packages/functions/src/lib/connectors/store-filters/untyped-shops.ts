import { SHADE_DESCRIPTION_REGEX, stripHtml } from "./shared.js";
import type { StoreFilterProduct, StoreProductFilter, StoreTitleParser } from "./types.js";

/**
 * Brand stores that sell mostly their own polish and leave `product_type` empty on many or all of
 * it, so the generic gate dropped about 550 of their polishes (product lists of 2026-12-27). A
 * product without a type is a shade when its title names no set, coat, tool or merch, it costs what
 * one bottle costs, and its description describes a polish. Several shades have no description at
 * all, or only a story: for a store with `bottlePrices` one of those exact prices is enough.
 *
 * Everything else, a typed product included, defers to the generic gate; only care products, refills
 * and unnamed overpours that the gate would read as a coat are dropped (`NEVER_A_POLISH_REGEX`).
 */
interface UntypedShop {
  /** The store's usual bottle prices, where nothing that is no polish costs the same unnoticed. */
  bottlePrices?: readonly number[];
  /** Shades whose name reads as something else ("Make of This Terrifying Gift"). */
  shadeTitles?: RegExp;
}

const UNTYPED_SHOPS: Readonly<Record<string, UntypedShop>> = {
  LoudBabbsShopify: { bottlePrices: [8, 10, 13.5] },
  LightsLacquerShopify: { bottlePrices: [13, 15] },
  RedEyedLacquerShopify: { bottlePrices: [9, 12.5, 13] },
  MoonShineManiShopify: {},
  DrunkFairyPolishShopify: {},
  PrismParadeShopify: {},
  GardenPathLacquersShopify: {},
  NightOwlLacquerShopify: { bottlePrices: [7, 9] },
};

const MIN_BOTTLE_PRICE = 5;
const MAX_BOTTLE_PRICE = 20;

const NOT_A_SHADE_TITLE_REGEX = new RegExp(
  "\\b(?:" +
    [
      // several shades, or one nobody names
      "collections?", "sets?", "bundles?", "duo", "trio", "quad", "kits?", "box", "pack", "calendar",
      "myster(?:y|ies)", "grab\\s+bag", "overpours?", "essentials", "samples?", "minis?", "not[- ]perfect",
      // coats and care (the generic gate knows the coats)
      "(?:base|top)\\s*coats?", "cuticle", "remover", "thinner", "additive", "fixer", "tamer", "refills?", "oils?",
      "scrub", "balm(?!-)", "lotion", "hand\\s+cream", "soap", "body\\s+mist", "spray", "mask", "wipes",
      // tools, nail art and merch
      "brush(?:es)?", "files?", "magnets?", "wands?", "mat", "tools?", "stickers?", "decals?", "vinyls?",
      "stencils?", "stamping", "plates?", "tattoos?", "powder", "celestial\\s+charms", "bag\\s+charm", "tape",
      "press[- ]ons?", "prints?", "posters?", "gift", "coloring\\s+book", "tees?", "t-?shirts?", "hoodie", "jersey", "tote", "bag",
      "pins?", "keychain", "mug", "linen", "aida", "quarter", "shipping", "insurance", "donation",
    ].join("|") +
    ")\\b",
  "i"
);

/** Also no shade when nothing but the price speaks for it; described shades may use these words. */
const NOT_A_SHADE_WITHOUT_TEXT_REGEX =
  /\b(?:charms?|buffers?|tweezers?|clippers?|dotting|books?|bookmarks?|candles?|wax|melts?|earrings?|scrunchies?|socks?|pouch(?:es)?|lip|swatch(?:es)?|sticks?|pens?|rings?|cards?|cups?|patch(?:es)?|labels?|racks?|holders?|lanyards?)\b/i;

/** Tagged with a coat or priced like a bottle, but nothing to wear on nails. */
const NEVER_A_POLISH_REGEX = /\b(?:hand\s+cream|sugar\s+scrub|acetone\s+additive|refills?|overpours|coloring\s+book)\b/i;

export function plainTitle(product: StoreFilterProduct): string {
  return typeof product.title === "string" ? product.title.replace(/\s+/g, " ").trim() : "";
}

export function lowestPrice(variants: unknown): number | null {
  const prices = (Array.isArray(variants) ? variants : [])
    .map((variant) => Number.parseFloat(String((variant as { price?: unknown } | null)?.price)))
    .filter((price) => Number.isFinite(price));
  return prices.length > 0 ? Math.min(...prices) : null;
}

function isUntypedShade(product: StoreFilterProduct, shop: UntypedShop): boolean | null {
  const title = plainTitle(product);
  if (typeof product.product_type === "string" && product.product_type.trim() !== "") {
    return null;
  }
  if (NEVER_A_POLISH_REGEX.test(title)) {
    return false;
  }
  const price = lowestPrice(product.variants);
  if (
    (NOT_A_SHADE_TITLE_REGEX.test(title) && !shop.shadeTitles?.test(title)) ||
    price === null ||
    price < MIN_BOTTLE_PRICE ||
    price > MAX_BOTTLE_PRICE
  ) {
    return null;
  }
  if (SHADE_DESCRIPTION_REGEX.test(stripHtml(product.body_html))) {
    return true;
  }
  return shop.bottlePrices?.includes(price) && !NOT_A_SHADE_WITHOUT_TEXT_REGEX.test(title) ? true : null;
}

/** The rule above for a shop with a filter file of its own. */
export function untypedShopFilter(shop: UntypedShop): StoreProductFilter {
  return (product) => isUntypedShade(product, shop);
}

export const UNTYPED_SHOP_FILTERS: Readonly<Record<string, StoreProductFilter>> = Object.fromEntries(
  Object.entries(UNTYPED_SHOPS).map(([source, shop]) => [source, (product: StoreFilterProduct) => isUntypedShade(product, shop)])
);

/** The title's first group when `pattern` matches it, else null (the raw title is kept). */
function nameFrom(pattern: RegExp): StoreTitleParser {
  return (product) => pattern.exec(plainTitle(product))?.[1].trim() || null;
}

const drunkFairyName = nameFrom(/^([^|]+?)\s*\|(?!.*\bcoat\b).*\b(?:polish|topper|shimmer)\b/i);

/**
 * The name before the first "|". Two polishes were remade under their old name and only the handle
 * says so ("crimson-claus-v2-holo-daze"); they are other polishes, so the version joins the name.
 */
function parseDrunkFairyTitle(product: StoreFilterProduct): string | null {
  const name = drunkFairyName(product);
  const version = typeof product.handle === "string" ? /-v-?(\d)(?:-|$)/.exec(product.handle)?.[1] : undefined;
  return name && version ? `${name} v${version}` : name;
}

/** Notes these stores put around the shade name. A title that names a coat stays whole. */
export const UNTYPED_SHOP_TITLE_PARSERS: Readonly<Record<string, StoreTitleParser>> = {
  // "Rainbow Fish | Flaky Jelly Nail Polish"
  DrunkFairyPolishShopify: parseDrunkFairyTitle,
  // "Walking After Midnight 2.0 - LE Comeback"
  MoonShineManiShopify: nameFrom(/^(.+?)\s+-\s+LE\b.*$/),
  // "Candy Cane (LE Crelly)", "Glimmer (Small Batch LE)"
  NightOwlLacquerShopify: nameFrom(/^(.+?)\s*\((?:[^()]*\s)?LE(?:\s[^()]*)?\)$/),
  // "Ghosted - Glow-In-The-Dark Topper", "Noir - One Coat Black"
  PrismParadeShopify: nameFrom(/^(.+?)\s+-\s+(?:.*\btopper|one\s+coat\s+\w+)$/i),
  // "Small Batch: Keep the Devil at Bay", "Enchanted Pages: GPL x simplymadetobe"
  GardenPathLacquersShopify: nameFrom(/^(?:small\s+batch:\s*(?=\S))?(.+?)(?::\s*GPL\s+x\b.*)?$/i),
};
