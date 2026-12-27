import { SHADE_DESCRIPTION_REGEX, stripHtml } from "./shared.js";
import type { StoreFilterProduct, StoreProductFilter, StoreTitleParser } from "./types.js";

/**
 * Brand stores that sell mostly their own polish and leave `product_type` empty on many or all of
 * it, so the generic gate dropped about 550 of their polishes (product lists of 2026-12-27). A
 * product without a type is a shade when its title names no set, coat, tool or merch, it costs what
 * one bottle costs, and its description describes a polish. Several shades have no description at
 * all, or only a story: for a store with `bottlePrices` one of those exact prices is enough.
 *
 * Everything else, a typed product included, defers to the generic gate, so the rule only ever adds.
 */
interface UntypedShop {
  /** The store's usual bottle prices, where nothing that is no polish costs the same unnoticed. */
  bottlePrices?: readonly number[];
}

const UNTYPED_SHOPS: Readonly<Record<string, UntypedShop>> = {
  LoudBabbsShopify: { bottlePrices: [8, 10, 13.5] },
  LightsLacquerShopify: { bottlePrices: [13, 15] },
  RedEyedLacquerShopify: { bottlePrices: [9, 12.5, 13] },
  MoonShineManiShopify: {},
  DrunkFairyPolishShopify: {},
  PrismParadeShopify: {},
  GardenPathLacquersShopify: {},
  NightOwlLacquerShopify: {},
};

const MIN_BOTTLE_PRICE = 5;
const MAX_BOTTLE_PRICE = 20;

const NOT_A_SHADE_TITLE_REGEX = new RegExp(
  "\\b(?:" +
    [
      // several shades, or one nobody names
      "collections?", "sets?", "bundles?", "duo", "trio", "quad", "kits?", "box", "pack", "calendar",
      "myster(?:y|ies)", "grab\\s+bag", "essentials", "samples?", "minis?", "not[- ]perfect",
      // coats and care (the generic gate knows the coats)
      "(?:base|top)\\s*coats?", "cuticle", "remover", "thinner", "additive", "fixer", "refills?", "oils?",
      "scrub", "balm(?!-)", "lotion", "hand\\s+cream", "soap", "mist", "spray", "mask", "wipes",
      // tools, nail art and merch
      "brush(?:es)?", "files?", "magnets?", "wands?", "mat", "tools?", "stickers?", "decals?", "vinyls?",
      "stencils?", "stamping", "plates?", "tattoos?", "powder", "celestial\\s+charms", "bag\\s+charm", "tape",
      "press[- ]ons?", "prints?", "posters?", "gift", "tees?", "t-?shirts?", "hoodie", "jersey", "tote", "bag",
      "pins?", "keychain", "mug", "linen", "aida", "quarter", "shipping", "insurance", "donation",
    ].join("|") +
    ")\\b",
  "i"
);

function plainTitle(product: StoreFilterProduct): string {
  return typeof product.title === "string" ? product.title.replace(/\s+/g, " ").trim() : "";
}

function lowestPrice(variants: unknown): number | null {
  const prices = (Array.isArray(variants) ? variants : [])
    .map((variant) => Number.parseFloat(String((variant as { price?: unknown } | null)?.price)))
    .filter((price) => Number.isFinite(price));
  return prices.length > 0 ? Math.min(...prices) : null;
}

function isUntypedShade(product: StoreFilterProduct, shop: UntypedShop): true | null {
  const price = lowestPrice(product.variants);
  if (
    (typeof product.product_type === "string" && product.product_type.trim() !== "") ||
    NOT_A_SHADE_TITLE_REGEX.test(plainTitle(product)) ||
    price === null ||
    price < MIN_BOTTLE_PRICE ||
    price > MAX_BOTTLE_PRICE
  ) {
    return null;
  }
  const described = SHADE_DESCRIPTION_REGEX.test(stripHtml(product.body_html));
  return described || shop.bottlePrices?.includes(price) ? true : null;
}

export const UNTYPED_SHOP_FILTERS: Readonly<Record<string, StoreProductFilter>> = Object.fromEntries(
  Object.entries(UNTYPED_SHOPS).map(([source, shop]) => [source, (product: StoreFilterProduct) => isUntypedShade(product, shop)])
);

/** The title's first group when `pattern` matches it, else null (the raw title is kept). */
function nameFrom(pattern: RegExp): StoreTitleParser {
  return (product) => pattern.exec(plainTitle(product))?.[1].trim() || null;
}

/** Notes these stores put around the shade name. A title that names a coat stays whole. */
export const UNTYPED_SHOP_TITLE_PARSERS: Readonly<Record<string, StoreTitleParser>> = {
  // "Rainbow Fish | Flaky Jelly Nail Polish"
  DrunkFairyPolishShopify: nameFrom(/^([^|]+?)\s*\|(?!.*\bcoat\b).*\b(?:polish|topper)\b/i),
  // "Walking After Midnight 2.0 - LE Comeback"
  MoonShineManiShopify: nameFrom(/^(.+?)\s+-\s+LE\b.*$/),
  // "Candy Cane (LE Crelly)", "Glimmer (Small Batch LE)"
  NightOwlLacquerShopify: nameFrom(/^(.+?)\s*\((?:[^()]*\s)?LE(?:\s[^()]*)?\)$/),
  // "Ghosted - Glow-In-The-Dark Topper", "Noir - One Coat Black"
  PrismParadeShopify: nameFrom(/^(.+?)\s+-\s+(?:.*\btopper|one\s+coat\s+\w+)$/i),
  // "Small Batch: Keep the Devil at Bay", "Enchanted Pages: GPL x simplymadetobe"
  GardenPathLacquersShopify: nameFrom(/^(?:small\s+batch:\s*(?=\S))?(.+?)(?::\s*GPL\s+x\b.*)?$/i),
};
