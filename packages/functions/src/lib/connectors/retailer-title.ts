/**
 * Retailer listing title parser. Multi-brand stores (Beyond Polish, Harlow & Co,
 * Hypnotic Polish) title listings like
 * "OPI Nail Lacquer - No Room for the Blues 0.5 oz - #NLB83": brand, product
 * line, shade, size and vendor code in one string. Pure, no I/O.
 */

import { GENERIC_LABEL_NAMES, shadeNameKey } from "swatchwatch-shared";
import type { SourceKind } from "../source-settings.js";
import { MAX_PRODUCT_TITLE_LENGTH } from "../product-category.js";
import { isLabelTextOnly } from "../suggested-shade-name";

export interface RetailerTitle {
  shadeName: string;
  productLine: string | null;
  vendorCode: string | null;
  isSet: boolean;
}

const RETAILER_LINE_WORDS =
  "nail lacquer|nail polish|lacquer|polish|infinite shine|nature strong|vinylux|shellac|lakur|pure colour|patent shine|gel lab pro|gel couture|breathable|enhanced colour";

/** Segments naming a product line ("Nail Lacquer", "Infinite Shine", "Lakur Enhanced Colour"). */
export const RETAILER_LINE_REGEX = new RegExp(String.raw`\b(?:${RETAILER_LINE_WORDS})\b`, "i");

/** A segment that starts with a product-line word ("Nail Lacquer", "Infinite Shine Gel"). */
// The whole first segment must be line words ("Nail Lacquer", "Infinite Shine"): a shade whose
// name merely starts with one ("Polish Me Crazy - Pink") is kept whole.
const LEADING_LINE_REGEX = new RegExp(String.raw`^(?:${RETAILER_LINE_WORDS})(?:\s+(?:${RETAILER_LINE_WORDS}))*$`, "i");

/**
 * Words marking a multi-item listing (set, combo, duo, collection ...). A set word counts only as
 * the last word of a segment ("Sonnet Fall Collection"), so a shade like "Set Sail" is not a set.
 * Apply it with `isRetailerSetSegment`, which trims trailing punctuation first.
 */
export const RETAILER_SET_REGEX = /\b(?:sets?|combo|duo|trio|quad|collection|kit|bundle)$/i;

/** Whether one title segment (size already stripped) ends in a set word. */
export function isRetailerSetSegment(segment: string): boolean {
  return RETAILER_SET_REGEX.test(segment.replace(/[\s.,;:!?*)\]]+$/, ""));
}

const PRE_ORDER_REGEX = /^\s*(?:\*PRE-ORDER\*|PRE-ORDER:)\s*/i;
const VENDOR_CODE_REGEX = /^#\s*([A-Z0-9][A-Z0-9.-]*)$/i;
// At least two characters: "Lucky #7" is a shade number, not a vendor code.
const TRAILING_CODE_REGEX = /\s+#([A-Z0-9][A-Z0-9.-]+)$/i;
const TRAILING_SIZE_REGEX = /\s*\(?\d*\.?\d+\s*(?:oz|ml)\.?\)?$/i;
const TRAILING_MULTIPACK_REGEX = /\s*\d+X Nail Lacquer$/i;
const LEADING_LACQUER_SET_REGEX = /^\s*Lacquer Set\b/i;
const TRAILING_FINISH_REGEX = /\s*\((?:magnetic|thermal|flakie|shimmer|holo)\)$/i;
// A size anywhere in a segment, with an optional parenthesized second unit:
// "2oz (59ml)", "60 ml (2 oz)", "0.5 fl oz", "(15ml)".
const SIZE_UNIT = String.raw`(?:fl\.?\s*oz|oz|ml)`;
const INLINE_SIZE_REGEX = new RegExp(
  String.raw`(?:^|\s+)\(?\d*\.?\d+\s*${SIZE_UNIT}\b\.?\)?(?:\s*\(\s*\d*\.?\d+\s*${SIZE_UNIT}\.?\s*\))?`,
  "gi"
);
// Stock and edition notes at the end of a segment: "(LE)", "(Limited Edition)",
// "(Discontinued, last chance)", "(Reflective)", "(Unscented)".
const TRAILING_NOTE_REGEX = /\s*\((?:LE|Limited Edition|Discontinued[^)]*|Reflective|Unscented)\)$/i;
const TRAILING_REFILL_REGEX = /\s+Refill$/i;
// "Empire Red Mini" -> "Empire Red"; only with at least two other words ("Cooper Mini" stays).
const TRAILING_MINI_REGEX = /^(\S+(?:\s+\S+)+)\s+Mini$/i;

/** Strips sizes anywhere and trailing notes / Refill / Mini until nothing more comes off. */
function stripSegmentNoise(segment: string): string {
  let value = segment.replace(INLINE_SIZE_REGEX, " ").replace(/\s+/g, " ").trim();
  for (;;) {
    const next = value
      .replace(TRAILING_SIZE_REGEX, "")
      .replace(TRAILING_NOTE_REGEX, "")
      .replace(TRAILING_REFILL_REGEX, "")
      .replace(TRAILING_MINI_REGEX, "$1")
      .trim();
    if (next === value) return value;
    value = next;
  }
}

/** A code written at the end of a sentence ("#1122.") loses the dot. */
function trimCode(code: string): string {
  return code.replace(/\.+$/, "");
}

/** Whether a whole name reads as a `#CODE` segment ("#Zp1300", "#NLB83"), which is never a shade name a retailer title parses to. */
export function isVendorCodeSegment(value: string): boolean {
  return VENDOR_CODE_REGEX.test(value.trim());
}

/**
 * Retailer words that never make a shade name by themselves: product-line, collection / season and
 * size words. Only what the label-text rule (`isLabelTextOnly`, #569) does not know, or knows only
 * inside a phrase ("nail" of "nail polish"): finish, product and size text is that rule's.
 */
export const GENERIC_NAME_WORDS: readonly string[] = [
  // Product line.
  "nail", "enamel", "color", "colour", "shine", "infinite", "long", "wear", "longwear",
  // Collection / season.
  "spring", "summer", "fall", "autumn", "winter", "holiday", "collection", "limited", "edition", "new",
  // Size.
  "full", "size", "oz", "ml", "travel",
];
/**
 * Care products are catalog items named by what they are ("Top Coat", "Nail Hardener"), so for
 * them the label-text rule, written for the shade name of a bottle photo, does not apply.
 */
const CARE_PRODUCT_NAME_REGEX = /\b(?:(?:top|base)\s*coats?|strengthener|hardener|treatment)\b/i;
const GENERIC_NAME_WORD_SET: ReadonlySet<string> = new Set(GENERIC_NAME_WORDS);
const LINE_PHRASE_REGEX = new RegExp(String.raw`\b(?:${RETAILER_LINE_WORDS})\b`, "gi");

/** Lower-cased letters and digits only, so names compare whatever their case, punctuation and spacing. */
function lettersAndDigits(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * Whether a parsed name is only product-line, collection, set or size words ("Nail Lacquer",
 * "Fall 2024", "Mini 0.25 oz"), only label text ("Holographic", "Vernis à ongles"; two finish words
 * such as "Sheer Glow" are a name, as on a bottom sticker) or the brand itself: such a name is not
 * a shade name. Every word must be generic or a number, so "Mini Skirt" and "Fall In Love" are.
 */
export function isGenericRetailerName(name: string, brand?: string | null): boolean {
  const compact = lettersAndDigits(name);
  if (brand && compact !== "" && compact === lettersAndDigits(brand)) return true;
  if (!CARE_PRODUCT_NAME_REGEX.test(name) && isLabelTextOnly(name, undefined, { bottomSticker: true })) return true;
  const words = name
    .replace(INLINE_SIZE_REGEX, " ")
    .replace(LINE_PHRASE_REGEX, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
  return words.every((word) => /^\d+$/.test(word) || GENERIC_NAME_WORD_SET.has(word) || GENERIC_LABEL_NAMES.has(word) || RETAILER_SET_REGEX.test(word));
}

/**
 * The vendor code of a title that may carry several `#` segments. A `#` segment that only repeats
 * the shade name (Beyond Polish's "Zoya - Merritt 5 Oz. - #Zp1300 .5 oz. - #MERRITT") is a
 * hashtag, not a code. Of the rest a code with a digit wins over one without; then, as before,
 * the last whole-segment code, else the first code glued to the end of a name segment.
 */
function pickVendorCode(segmentCodes: readonly string[], inlineCodes: readonly string[], shadeName: string): string | null {
  const nameKey = shadeNameKey(shadeName);
  const isCode = (code: string) => code !== "" && shadeNameKey(code) !== nameKey;
  const segment = segmentCodes.filter(isCode);
  const inline = inlineCodes.filter(isCode);
  const withDigit = (codes: readonly string[]) => codes.filter((code) => /\d/.test(code));
  const pick = (segments: readonly string[], inlines: readonly string[]) =>
    segments[segments.length - 1] ?? inlines[0] ?? null;
  return pick(withDigit(segment), withDigit(inline)) ?? pick(segment, inline);
}

/** Collapses whitespace and lower-cases a string so brand and segment comparisons ignore spacing and case. */
function normalizeSpace(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Drops a leading title segment that is one of the brand names (longest name first), leaving the rest of the segments. */
function stripBrand(segments: string[], brands: readonly string[]): string[] {
  const first = segments[0];
  if (first === undefined) return segments;
  const have = normalizeSpace(first);
  // Longest first: the raw vendor "Bee's Knees Lacquer" before its alias target "Bee's Knees",
  // so "Lacquer" never stays behind as a product line or the start of the shade.
  const ordered = [...brands].sort((a, b) => normalizeSpace(b).length - normalizeSpace(a).length);
  for (const brand of ordered) {
    const wanted = normalizeSpace(brand);
    if (!wanted) continue;
    if (have === wanted) return segments.slice(1);
    if (have.startsWith(`${wanted} `)) {
      // Keep the remainder with its original casing.
      const rest = first.trim().replace(/\s+/g, " ").slice(wanted.length).trim();
      return [rest, ...segments.slice(1)];
    }
  }
  return segments;
}

/**
 * Reads the segments left after the brand. `sizedCodes` turns the sized-code rule on;
 * `usedSizedCode` tells whether it took a segment.
 */
/** A collection named by its season and year ("OPIcons Spring 2026", "Fall '26"). */
const DATED_COLLECTION_REGEX = /\b(?:spring|summer|fall|autumn|winter|holiday)\s+(?:20\d{2}|['\u2019]?2\d)$/i;

function readSegments(
  segments: readonly string[],
  cleaned: string,
  sizedCodes: boolean
): { title: RetailerTitle | null; usedSizedCode: boolean } {
  const segmentCodes: string[] = [];
  const inlineCodes: string[] = [];
  const names: string[] = [];
  // Text after the code of a title that already named its shade: the collection it belongs to
  // ("... Big Apple Energy 0.5 oz - #NLS072 - OPIcons Spring 2026"), never the shade (#552).
  const notes: string[] = [];
  const namesShade = (name: string) => !RETAILER_LINE_REGEX.test(name) && !isGenericRetailerName(name);
  let usedSizedCode = false;
  for (const segment of segments) {
    const code = VENDOR_CODE_REGEX.exec(segment);
    if (code) {
      segmentCodes.push(trimCode(code[1]));
      continue;
    }
    // A code glued to the end of a segment ("Skinny Dip 0.5 oz #1122").
    const inlineCode = TRAILING_CODE_REGEX.exec(segment);
    if (inlineCode) inlineCodes.push(trimCode(inlineCode[1]));
    const stripped = stripSegmentNoise(
      segment.replace(TRAILING_CODE_REGEX, "").replace(TRAILING_MULTIPACK_REGEX, "").trim()
    );
    // A code followed by a size ("#Zp1300 .5 oz.") is a code segment once the size is off, never
    // the shade name (#552). Only a code with a digit: "#Selfie .6 oz" is a hashtag-style name.
    const sizedCode = sizedCodes ? VENDOR_CODE_REGEX.exec(stripped) : null;
    if (sizedCode && /\d/.test(sizedCode[1])) {
      segmentCodes.push(trimCode(sizedCode[1]));
      usedSizedCode = true;
      continue;
    }
    if (stripped) (segmentCodes.length > 0 && names.some(namesShade) ? notes : names).push(stripped);
  }

  const isSet = LEADING_LACQUER_SET_REGEX.test(cleaned) || [...names, ...notes].some(isRetailerSetSegment);

  const lines: string[] = [];
  const shades: string[] = [];
  for (const name of names) {
    if (names.length > 1 && RETAILER_LINE_REGEX.test(name)) lines.push(name);
    else shades.push(name);
  }
  // Every segment reads like a line ("Nail Polish - Lacquer Up"): the last one is the shade.
  const lastLine = lines.length > 0 && shades.length === 0 ? lines.pop() : undefined;
  if (lastLine !== undefined) shades.push(lastLine);

  // "OPI - OPIcons Spring 2026 - #NLS072 - Big Apple Energy": the text before the code is a dated
  // collection, so the undated one after it is the shade (#948).
  const noted = notes.find((note) => namesShade(note) && !DATED_COLLECTION_REGEX.test(note));
  if (noted && shades.length > 0 && shades.every((shade) => DATED_COLLECTION_REGEX.test(shade))) shades.push(noted);

  const shadeName = shades[shades.length - 1]?.replace(TRAILING_FINISH_REGEX, "").trim();
  if (!shadeName) return { title: null, usedSizedCode };

  const vendorCode = pickVendorCode(segmentCodes, inlineCodes, shadeName);
  return { title: { shadeName, productLine: lines.length ? lines.join(" ") : null, vendorCode, isSet }, usedSizedCode };
}

/**
 * Parses one listing title. `brand` is the resolved brand; `extraPrefixes` are other spellings a
 * title may start with (the raw vendor when an alias renamed it: vendor "Lippmann", brand
 * "Deborah Lippmann", title "Lippmann Celeste"), stripped like the brand.
 */
export function parseRetailerTitle(
  title: string,
  brand: string,
  extraPrefixes: readonly string[] = []
): RetailerTitle | null {
  if (title.length > MAX_PRODUCT_TITLE_LENGTH) return null;
  const cleaned = hyphenateTitleDashes(title.replace(PRE_ORDER_REGEX, "").trim());
  if (!cleaned) return null;

  let segments = cleaned.split(" - ").map((s) => s.trim());
  segments = stripBrand(segments, [brand, ...extraPrefixes]);

  // The sized-code rule must not leave a line, collection or size segment (or the brand) as the
  // shade ("DND - Nail Lacquer - #12 .5 oz"), nor a title with no shade at all
  // ("Zoya - #Zp1300 .5 oz."): such a title is read without the rule, so the code stays the name
  // and the listing is kept.
  const { title: parsed, usedSizedCode } = readSegments(segments, cleaned, true);
  if (
    usedSizedCode &&
    (!parsed || [brand, ...extraPrefixes].some((name) => isGenericRetailerName(parsed.shadeName, name)))
  ) {
    return readSegments(segments, cleaned, false).title;
  }
  return parsed;
}

/** " – " and " — " separate title segments like " - ". */
function hyphenateTitleDashes(title: string): string {
  return title.replace(/\s+[–—]\s+/g, " - ");
}

/**
 * Parses a brand store's own title. A brand store's first segment is the brand, the raw vendor
 * or a product line only sometimes ("OPI Nail Lacquer - Big Apple Red", "Zoya Nail Polish -
 * Aurora", "Picture Polish – Atomic"); just as often it is part of the shade ("Night Swim - Holo"
 * at Example Lacquer). So the title is parsed with `parseRetailerTitle` (dashes read as " - ")
 * only when its first segment, case- and space-insensitively, is the brand or `rawVendor`, starts
 * with one of them plus a space, starts with a product-line word (`RETAILER_LINE_REGEX`), or is
 * the whole title; otherwise the trimmed title is the shade name, with no line or code.
 */
export function parseBrandStoreTitle(title: string, brand: string, rawVendor?: string | null): RetailerTitle | null {
  if (title.length > MAX_PRODUCT_TITLE_LENGTH) return null;
  const trimmed = title.trim();
  const parseable = hyphenateTitleDashes(trimmed);
  const segments = parseable.replace(PRE_ORDER_REGEX, "").split(" - ");
  const prefixes = rawVendor && normalizeSpace(rawVendor) !== normalizeSpace(brand) ? [rawVendor] : [];
  if (segments.length < 2) return parseRetailerTitle(parseable, brand, prefixes);

  const first = normalizeSpace(segments[0]);
  const startsWithName = [brand, ...prefixes].some((name) => {
    const wanted = normalizeSpace(name);
    return wanted !== "" && (first === wanted || first.startsWith(`${wanted} `));
  });
  if (startsWithName || LEADING_LINE_REGEX.test(first)) return parseRetailerTitle(parseable, brand, prefixes);
  return { shadeName: trimmed, productLine: null, vendorCode: null, isSet: false };
}

/**
 * The listing title of a non-Shopify connector record: a `brand` source through
 * `parseBrandStoreTitle`, a `retailer` or `feed` source through `parseRetailerTitle` (whose first
 * segment is always a brand).
 */
export function parseConnectorTitle(
  title: string,
  brand: string,
  kind: SourceKind,
  rawVendor?: string | null
): RetailerTitle | null {
  return kind === "brand" ? parseBrandStoreTitle(title, brand, rawVendor) : parseRetailerTitle(title, brand);
}
