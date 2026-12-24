import { GENERIC_LABEL_NAMES, editSimilarity, isBrandText, isVendorCodeAlias, normalizeMatchText } from "swatchwatch-shared";
import { GENERIC_BRAND_WORDS, brandCoreName } from "./brand-resolve";
import { isLabelTextOnly } from "./suggested-shade-name";

/**
 * Whether the name read off the front of a bottle contradicts the shade about to be matched (#582).
 * Bottle eval 2026-12-24, sample 285: the bottom photo showed a neighbouring bottle's "morgana"
 * sticker while the front read "eventide", a shade the catalog lacks, and Morgana was matched.
 * Most front reads are not shade names (the brand, a product line, "ON OFF"), so every kind of
 * other text is ruled out first. Pure.
 */

/** Words of product lines and instructions printed on fronts: a read with one is no shade name. */
const FRONT_LABEL_WORDS: ReadonlySet<string> = new Set([
  ...GENERIC_LABEL_NAMES,
  ...GENERIC_BRAND_WORDS,
  "formula",
  "wear",
  "collection",
  "edition",
  "designer",
  "boutique",
]);

/** Shortest word compared with the brand on its own ("Party Star" on a Starrily bottle). */
const BRAND_WORD_MIN_CHARS = 4;

/** `disagrees` is the only verdict that turns a match into a question; the others say why it does not. */
export type FrontNameVerdict =
  | "disagrees"
  | "agrees"
  | "incomplete"
  | "too_short"
  | "label_text"
  | "brand"
  | "collection_or_finish";

export interface FrontNameCheck {
  verdict: FrontNameVerdict;
  /** Best edit similarity of the read to the shade's name and aliases; null when it was not compared. */
  similarity: number | null;
}

export interface FrontNameCheckInput {
  front: string;
  incomplete: boolean;
  /** The matched shade's name and aliases (vendor codes are ignored). */
  shadeNames: readonly string[];
  /** Every brand the bottle may be of: the pool's, and brand text read off it. */
  brandNames: readonly string[];
  collections: readonly string[];
  finishWords: Iterable<string>;
}

export interface FrontNameLimits {
  minChars: number;
  /** A read at least this similar to a name of the shade does not contradict it. */
  maxSimilarity: number;
  /** A read at least this similar to a collection name is that collection. */
  collectionSimilarity: number;
}

function wordKeys(text: string): string[] {
  return text.split(/[\s/|,;:.\-]+/).map(normalizeMatchText).filter((word) => word.length > 0);
}

function contains(a: string, b: string): boolean {
  return a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a));
}

/** The read is, holds or is part of a brand name, misreads included ("hbshimmer", "MORNING CRACKED", "macaron"). */
function isBrandRead(key: string, words: readonly string[], brandNames: readonly string[]): boolean {
  const brandKeys = brandNames
    .flatMap((name) => [name, brandCoreName(name) ?? ""])
    .map(normalizeMatchText)
    .filter((brandKey) => brandKey.length >= 3);
  return brandKeys.some(
    (brandKey) =>
      contains(key, brandKey) ||
      isBrandText(key, brandKey) ||
      words.some((word) => word.length >= BRAND_WORD_MIN_CHARS && isBrandText(word, brandKey))
  );
}

export function checkFrontName(input: FrontNameCheckInput, limits: FrontNameLimits): FrontNameCheck {
  const skip = (verdict: FrontNameVerdict): FrontNameCheck => ({ verdict, similarity: null });
  const key = normalizeMatchText(input.front);
  if (input.incomplete) return skip("incomplete");
  if (key.length < limits.minChars) return skip("too_short");

  const words = wordKeys(input.front);
  if (isBrandRead(key, words, input.brandNames)) return skip("brand");
  // "ON OFF" is how the cap turns, printed on several brands' fronts.
  const onOff = words.some((word, i) => word === "on" && words[i + 1] === "off");
  if (onOff || words.some((word) => FRONT_LABEL_WORDS.has(word)) || GENERIC_LABEL_NAMES.has(key)) return skip("label_text");

  const finishWords = [...input.finishWords];
  const collectionKeys = input.collections.map(normalizeMatchText).filter((collection) => collection.length >= limits.minChars);
  if (
    isLabelTextOnly(input.front, finishWords) ||
    finishWords.some((word) => normalizeMatchText(word) === key) ||
    collectionKeys.some((collection) => contains(key, collection) || editSimilarity(key, collection) >= limits.collectionSimilarity)
  ) {
    return skip("collection_or_finish");
  }

  const nameKeys = input.shadeNames.filter((name) => !isVendorCodeAlias(name)).map(normalizeMatchText).filter((name) => name.length > 0);
  const similarity = nameKeys.reduce((best, name) => Math.max(best, editSimilarity(key, name)), 0);
  // A read that is part of the name ("Dark Music" of "Dark Music - Shimmer") is that name.
  const agrees = nameKeys.length === 0 || similarity >= limits.maxSimilarity || nameKeys.some((name) => contains(key, name));
  return { verdict: agrees ? "agrees" : "disagrees", similarity };
}
