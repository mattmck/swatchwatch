import { GENERIC_LABEL_NAMES, normalizeMatchText } from "swatchwatch-shared";
import type { CaptureEvidence, CaptureNameRead } from "./capture-evidence";
import { DEFAULT_FINISH_CATALOG } from "./finishes";

/**
 * The shade name the create card is prefilled with (#569). A name read off a bottle is used only
 * when it is more than label text: a finish word ("Holographic"), a product word ("Nail Polish",
 * "Top Coat") or a size ("15 ml") on its own is never a shade name, so the field stays empty
 * rather than holding a guess the user saves as is. A real name that contains such a word
 * ("Holo Taco", "Glitter Bomb", "Chrome Hearts") is kept. Pure: this only chooses the prefill and
 * never touches `evidence.shadeName`, so matching and the verdict are unchanged.
 */

/**
 * Product words the matcher's stop list (`GENERIC_LABEL_NAMES`) does not hold. They live here and
 * not there because that list also decides which catalog names can match.
 */
const EXTRA_PRODUCT_LABEL_NAMES: readonly string[] = [
  "treatment",
  "nail treatment",
  "nail varnish",
  "varnish",
  "enamel",
  "gel polish",
  "nail hardener",
  "hardener",
  "strengthener",
];

/** Finish words printed on labels that the finish catalog has no type or alias for. */
const EXTRA_FINISH_LABEL_NAMES: readonly string[] = ["chrome", "foil", "iridescent", "reflective", "pearlescent"];

/** Words that join label phrases ("Holographic Finish", "Shimmer and Glitter"); never a name with only those around them. */
const FILLER_WORDS: ReadonlySet<string> = new Set(["finish", "effect", "and", "with"]);

/** A size or volume as printed (lower-cased): "15ml", "0.5 fl oz", "0,5 fl. oz.", "9 g", "15 ml e" (the estimated sign). */
const SIZE_PATTERN = /(?<![a-z\d])\d+(?:[.,]\d+)?\s*(?:ml|fl\.?\s?oz|floz|oz|cl|l|g)\b\.?(?:\s*e\b)?/g;

/** Longest label phrase, in words ("shake well before use", "glow in the dark"). */
const MAX_PHRASE_WORDS = 5;

/** The built-in finish names and aliases, for callers without the runtime catalog. */
export function defaultFinishWords(): string[] {
  return [...DEFAULT_FINISH_CATALOG.validNames, ...DEFAULT_FINISH_CATALOG.aliases.keys()];
}

/** Every phrase that is label text, as `normalizeMatchText` keys ("top coat" = "topcoat"). */
function labelPhraseKeys(finishWords: Iterable<string>): Set<string> {
  const keys = new Set<string>(GENERIC_LABEL_NAMES);
  const add = (text: string) => {
    const key = normalizeMatchText(text);
    if (key.length > 0) keys.add(key);
  };
  for (const word of finishWords) add(word);
  for (const word of EXTRA_FINISH_LABEL_NAMES) add(word);
  for (const word of EXTRA_PRODUCT_LABEL_NAMES) add(word);
  return keys;
}

/** Lower-case words of a printed text: accents folded, apostrophes dropped, "&" read as "and". */
function labelWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’'`]/g, "")
    .replace(/&/g, " and ")
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

/**
 * True when `text` is only label text: nothing but sizes, or words that split entirely into
 * finish phrases and product phrases (whole phrases, so "In The Dark" is a name although "glow in
 * the dark" is a finish), with filler words and bare numbers allowed between them. A text with any
 * other word is a name: "Holo Taco", "Glitter Bomb", "Matte About You".
 */
export function isLabelTextOnly(text: string, finishWords: Iterable<string> = defaultFinishWords()): boolean {
  const withoutSizes = text.replace(/℮/g, " ").toLowerCase().replace(SIZE_PATTERN, " ");
  const words = labelWords(withoutSizes);
  if (words.length === 0) return true;

  const phrases = labelPhraseKeys(finishWords);
  // covered[i]: the first i words split into label phrases and fillers; named[i]: with a phrase among them.
  const covered: boolean[] = [true];
  const named: boolean[] = [false];
  for (let end = 1; end <= words.length; end += 1) {
    covered[end] = false;
    named[end] = false;
    for (let start = Math.max(0, end - MAX_PHRASE_WORDS); start < end; start += 1) {
      if (!covered[start]) continue;
      const isPhrase = phrases.has(words.slice(start, end).join(""));
      const isFiller = end - start === 1 && (FILLER_WORDS.has(words[start]) || /^\d+$/.test(words[start]));
      if (!isPhrase && !isFiller) continue;
      covered[end] = true;
      if (isPhrase || named[start]) named[end] = true;
    }
  }
  // Fillers alone ("42", "And") are no label phrase: such a text is left to the user to judge.
  return covered[words.length] && named[words.length];
}

export interface SuggestedShadeName {
  /** The prefill, or null when no usable name was read. */
  name: string | null;
  /** `typed`: the user's own text; `read`: a name read off the bottle; null without a name. */
  source: "typed" | "read" | null;
  /** Every name the frames read, in evidence order (newest first), with whether it could be a shade name. */
  reads: Array<CaptureNameRead & { usable: boolean }>;
}

/**
 * The create card's shade name. A name the user typed is theirs and is used as is. Otherwise the
 * first usable read wins in this order: a complete name off the bottom sticker, a complete name
 * off another surface (the box), then the same for names read only in part; within each, the
 * newest photo's (the evidence lists frames newest first). The front never supplies one
 * (`surfaceReadsShadeName`).
 */
export function suggestShadeName(
  evidence: CaptureEvidence,
  finishWords: Iterable<string> = defaultFinishWords()
): SuggestedShadeName {
  const words = [...finishWords];
  const typed = evidence.shadeNameTyped ? evidence.shadeName?.trim() : undefined;
  // Evidence built without frames (a test, a caller with only `shadeName`) has the one read.
  const frameReads: CaptureNameRead[] = evidence.nameReads
    ?? (evidence.shadeName && !evidence.shadeNameTyped
      ? [{ text: evidence.shadeName, surface: null, complete: !evidence.shadeNameIncomplete }]
      : []);
  const reads = frameReads.map((read) => ({ ...read, usable: !isLabelTextOnly(read.text, words) }));
  if (typed) return { name: typed, source: "typed", reads };

  const usable = reads.filter((read) => read.usable);
  const pick =
    usable.find((read) => read.complete && read.surface === "bottom")
    ?? usable.find((read) => read.complete)
    ?? usable.find((read) => read.surface === "bottom")
    ?? usable[0];
  return pick ? { name: pick.text.trim(), source: "read", reads } : { name: null, source: null, reads };
}
