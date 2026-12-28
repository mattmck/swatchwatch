import type { StoreFilterProduct } from "./types.js";
import { plainTitle } from "./untyped-shops.js";

/**
 * Nails.INC (nailsinc.com) lists its polishes twice: once for the UK and once for the US, under the
 * vendor "Nails.INC (US)" with a dollar price in a shop that reports pounds. Only the UK listing is read.
 */
export function isNailsIncPolish(product: StoreFilterProduct): boolean | null {
  const vendor = typeof product.vendor === "string" ? product.vendor.trim().toLowerCase() : "";
  if (vendor !== "nails.inc") {
    return false;
  }
  // "gelLED" is lamp-cured gel; the mani system's top coat is named like its shades.
  return product.product_type === "Nail Polish" ? !/^(?:gelled\b|top\s+coat\s+-)/i.test(plainTitle(product)) : null;
}

/** What the shop writes after a shade's name, longest first. */
const LINES =
  "(?:it[’']?s longevity 2-step creatine-powered mani system|45 second speedy gloss|1-step gel(?:-like)?(?: it[’']?s topless)?|it[’']?s topless(?: jelly effect 1-step gel-like scented)?|" +
  "quick[- ]drying|plant power(?: plant based)?(?: vegan)?|gel effect|jelly effect|nailpure|nailkale|neon lite|neon|" +
  "euphoria highlight|hd glitter|mirror chrome|marble effect|leather effect|colour changing|crystal infused|" +
  "beach bottled|beach nude|get undressed|glow-enhancing nail perfector|pearlescent|iridescent|magnet effect|" +
  "(?:fruity|marshmallow)-scented|vegan)";
const POLISH_REGEX = /\s*[-–]?\s*\b(?:nail\s+)?polish(?:\s+topper)?$/i;
const LINE_REGEX = new RegExp(`(?:\\s+[-–])?\\s+${LINES}$`, "i");
/** Names that would lose a word of their own, or meet another polish's name ("Hailey 1-Step Gel …"). */
const KEPT_NAMES: Readonly<Record<string, string>> = {
  "under the leather effect nail polish": "Under The Leather",
  "hailey quick drying nail polish": "Hailey Quick Drying",
};
const COAT_REGEX = /\b(?:base|top)\s*coat\b/i;

/** The shade name without the line and "Nail Polish"; null keeps the title (coats). */
export function parseNailsIncTitle(product: StoreFilterProduct): string | null {
  const title = plainTitle(product);
  if (COAT_REGEX.test(title)) {
    return null;
  }
  const kept = KEPT_NAMES[title.toLowerCase()];
  if (kept) {
    return kept;
  }
  let name = title.replace(POLISH_REGEX, "");
  for (let cut = name.replace(LINE_REGEX, ""); cut !== name; cut = name.replace(LINE_REGEX, "")) {
    name = cut;
  }
  name = name.replace(/\s*[-–]$/, "").trim();
  return name && name !== title ? name : null;
}
