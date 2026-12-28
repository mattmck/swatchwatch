import { classifyIngestedProduct, MAX_PRODUCT_TITLE_LENGTH, type IngestedProductClassification } from "../product-category.js";
import {
  parseAlchemyLacquersTitle,
  parseBarryMTitle,
  parseCoteTitle,
  parsePiggyPaintTitle,
  parseWetNWildTitle,
} from "./store-filters/brand-store-titles.js";
import { parseChinaGlazeTitle } from "./store-filters/china-glaze.js";
import { parseCrackedPolishTitle } from "./store-filters/cracked-polish.js";
import { parseGlamPolishTitle } from "./store-filters/glam-polish.js";
import { parseLeMiniMacaronTitle, parseLeMiniMacaronTitleParts } from "./store-filters/le-mini-macaron.js";
import { parseOrlyMiniTitle, parseOrlyTitle } from "./store-filters/orly.js";
import { parsePaintedPolishTitle } from "./store-filters/painted-polish.js";
import { parsePicturePolishTitle } from "./store-filters/picture-polish.js";
import { parsePolishPickupTitle } from "./store-filters/polish-pickup-title.js";
import { parsePotionPolishTitle } from "./store-filters/potion-polish.js";
import { parseStarrilyTitle } from "./store-filters/starrily.js";
import { parseSwampGlossTitle } from "./store-filters/swamp-gloss.js";
import { parsePiColorsTitle } from "./store-filters/pi-colors.js";
import { parseLuridLacquerTitle } from "./store-filters/lurid-lacquer.js";
import { parseJessicaTitle } from "./store-filters/jessica.js";
import { parseBcbLacquersTitle } from "./store-filters/bcb-lacquers.js";
import { parseClionadhTitle } from "./store-filters/clionadh.js";
import { parseArcanaLacquerTitle } from "./store-filters/arcana-lacquer.js";
import { parseLumenTitle } from "./store-filters/lumen.js";
import { parseNailsIncTitle } from "./store-filters/nails-inc.js";
import { UNTYPED_SHOP_TITLE_PARSERS } from "./store-filters/untyped-shops.js";
import type { LineAndShadeTitle } from "./store-filters/brand-store-titles.js";
import type { OtherSizeTitle, StoreFilterProduct, StoreTitleParser } from "./store-filters/types.js";

export {
  parseAlchemyLacquersTitle,
  parseBarryMTitle,
  parseChinaGlazeTitle,
  parseCoteTitle,
  parseCrackedPolishTitle,
  parseGlamPolishTitle,
  parseLeMiniMacaronTitle,
  parseOrlyTitle,
  parsePaintedPolishTitle,
  parsePicturePolishTitle,
  parsePiggyPaintTitle,
  parsePolishPickupTitle,
  parsePotionPolishTitle,
  parseStarrilyTitle,
  parseSwampGlossTitle,
  parseWetNWildTitle,
};
export { parseLineAndShadeTitle } from "./store-filters/brand-store-titles.js";

/**
 * Per-source shade-name parsers for stores whose product title is not the shade name: the
 * Polish Pickup retailer, and brand stores whose titles carry a line prefix or a descriptor
 * suffix (wet n wild, Barry M, Piggy Paint, Côte, Alchemy Lacquers). Keyed by
 * `data_source.name`, so the non-Shopify connectors use it too: the WooCommerce and Big Cartel
 * gates ask `shopifyStoreShadeName` before their own title parsing (Picture Polish, Painted
 * Polish, Potion Polish). The raw title is always kept as `normalized.rawTitle`.
 */
export const SHOPIFY_STORE_TITLE_PARSERS: Readonly<Record<string, StoreTitleParser>> = {
  PolishPickupShopify: parsePolishPickupTitle,
  WetNWildShopify: parseWetNWildTitle,
  BarryMShopify: parseBarryMTitle,
  PiggyPaintShopify: parsePiggyPaintTitle,
  CoteShopify: parseCoteTitle,
  AlchemyLacquersShopify: parseAlchemyLacquersTitle,
  // Brand stores fixed after their first ingest (2026-11-10): shouted names (China Glaze), a
  // trailing line (Le Mini Macaron), collaboration and finish notes (Starrily), a trailing type
  // word or box code (Cracked Polish).
  ChinaGlazeShopify: parseChinaGlazeTitle,
  LeMiniMacaronShopify: parseLeMiniMacaronTitle,
  StarrilyShopify: parseStarrilyTitle,
  CrackedPolishShopify: parseCrackedPolishTitle,
  // Non-Shopify brand stores (enabled 2026-11-10).
  PicturePolishWooCommerce: parsePicturePolishTitle,
  PaintedPolishBigCartel: parsePaintedPolishTitle,
  PotionPolishBigCartel: parsePotionPolishTitle,
  // Brand store enabled 2026-11-13: trailing charity notes.
  SwampGlossShopify: parseSwampGlossTitle,
  // FX Magnetic, Harry Potter and Kwame titles carry the line next to the shade name.
  OrlyShopify: parseOrlyTitle,
  // Limited edition, doorbuster and group custom notes after the shade name.
  GlamPolishShopify: parseGlamPolishTitle,
  ...UNTYPED_SHOP_TITLE_PARSERS,
  NailsIncShopify: parseNailsIncTitle,
  LumenShopify: parseLumenTitle,
  ArcanaLacquerShopify: parseArcanaLacquerTitle,
  ClionadhShopify: parseClionadhTitle,
  BcbLacquersShopify: parseBcbLacquersTitle,
  JessicaWooCommerce: parseJessicaTitle,
  LuridLacquerShopify: parseLuridLacquerTitle,
  PiColorsShopify: parsePiColorsTitle,
};

/**
 * Brand stores whose title parser also names the product line the title carried (Le Mini
 * Macaron's "Fleur Bleue - Quick Dry Nail Polish"); the Shopify connector stores it as
 * `normalized.productLine`. Keyed by `data_source.name` like `SHOPIFY_STORE_TITLE_PARSERS`.
 */
export const SHOPIFY_STORE_TITLE_LINE_PARSERS: Readonly<
  Record<string, (product: StoreFilterProduct) => LineAndShadeTitle | null>
> = {
  LeMiniMacaronShopify: parseLeMiniMacaronTitleParts,
};

/**
 * Stores that list small bottles of a polish as products of their own (lib/other-size.ts). Keyed by
 * `data_source.name`; the name must be the one `SHOPIFY_STORE_TITLE_PARSERS` gives for the title.
 */
export const STORE_OTHER_SIZE_PARSERS: Readonly<Record<string, (title: unknown) => OtherSizeTitle | null>> = {
  OrlyShopify: parseOrlyMiniTitle,
};

/** The polish and size a title of `source` names when it is another bottle size, else null. */
export function storeOtherSize(source: string, title: unknown): OtherSizeTitle | null {
  const parser = Object.prototype.hasOwnProperty.call(STORE_OTHER_SIZE_PARSERS, source)
    ? STORE_OTHER_SIZE_PARSERS[source]
    : undefined;
  return parser ? parser(title) : null;
}

/** The product line the store's title parser read for `product`, or null. */
export function shopifyStoreProductLine(source: string, product: StoreFilterProduct): string | null {
  const parser = Object.prototype.hasOwnProperty.call(SHOPIFY_STORE_TITLE_LINE_PARSERS, source)
    ? SHOPIFY_STORE_TITLE_LINE_PARSERS[source]
    : undefined;
  return parser ? parser(product)?.productLine ?? null : null;
}

/**
 * Retailer sources whose own title parser stands in for retailer-mode titles and also yields
 * release tags (monthly drops). Brand-store parsers are not listed: their stores have no drops.
 */
export const SHOPIFY_TITLE_PARSER_SOURCES: readonly string[] = ["PolishPickupShopify"];

/** The store's shade name for `product`, or null when `source` has no parser or it declined. */
export function shopifyStoreShadeName(
  source: string,
  product: StoreFilterProduct & { vendor?: unknown }
): string | null {
  const parser = Object.prototype.hasOwnProperty.call(SHOPIFY_STORE_TITLE_PARSERS, source)
    ? SHOPIFY_STORE_TITLE_PARSERS[source]
    : undefined;
  return parser ? parser(product) : null;
}

/**
 * The connector gate's classification of a product whose store title parser named the shade
 * (`storeShadeName`, null when it has none): the raw title is classified, as in the Shopify gate,
 * unless it reads as a set (evidence `set`) and the parsed name does not. Then the dropped note
 * was the only set wording (the classifier itself drops stock notes such as "(FINAL 3 BOTTLES)", #631),
 * and the parsed name is classified instead. `shadeText` is the text that was classified.
 */
export function classifyWithStoreShadeName(
  title: string,
  storeShadeName: string | null,
  productType: string | null,
  tags: readonly string[]
): { gate: IngestedProductClassification; shadeText: string } {
  const gate = classifyIngestedProduct({ title, productType, tags });
  if (storeShadeName && gate.evidence === "set") {
    const parsed = classifyIngestedProduct({ title: storeShadeName, productType, tags });
    if (parsed.evidence !== "set") {
      return { gate: parsed, shadeText: storeShadeName };
    }
  }
  return { gate, shadeText: title };
}

/**
 * Removes one trailing whitespace-separated `PPU` token (or `(PPU)`): Polish Pickup
 * exclusives carry it in the shade name on some brand stores too. Case-sensitive;
 * returns the input when stripping would leave nothing.
 */
export function stripRetailerExclusiveSuffix(name: string): string {
  if (name.length > MAX_PRODUCT_TITLE_LENGTH) return name;
  const stripped = name.replace(/(?:\s+PPU|\s*\(PPU\))\s*$/, "").trim();
  return stripped ? stripped : name;
}

/** The first `Cap: N` (edition size) in product description text, else null. */
export function parseEditionCap(text: string | null): number | null {
  if (!text) {
    return null;
  }
  const match = /Cap:\s*(\d{1,5})/.exec(text);
  return match ? Number(match[1]) : null;
}
