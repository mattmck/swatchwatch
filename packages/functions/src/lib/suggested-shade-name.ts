import { GENERIC_LABEL_NAMES } from "swatchwatch-shared";
import type { CaptureEvidence, CaptureNameRead } from "./capture-evidence";
import { DEFAULT_FINISH_CATALOG } from "./finishes";

/**
 * The shade name the create card is prefilled with (#569). A name read off a bottle is used only
 * when it is more than label text: a finish word ("Holographic"), a product word ("Nail Polish",
 * "Top Coat", "Vernis à ongles") or a size ("15 ml") on its own is never a shade name, so the
 * field stays empty rather than holding a guess the user saves as is. A real name that contains
 * such a word ("Holo Taco", "Glitter Bomb", "Chrome Hearts") is kept, in any script, and on the
 * bottom sticker so is a name made of several finish words ("Sheer Glow"). Pure: this only
 * chooses the prefill and never touches `evidence.shadeName`, so matching and the verdict are
 * unchanged.
 */

/**
 * Product words the matcher's stop list (`GENERIC_LABEL_NAMES`) does not hold, in English and in
 * the languages printed on bottles sold in the US, Canada and Europe. They live here and not
 * there because that list also decides which catalog names can match.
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
  // French
  "vernis",
  "vernis à ongles",
  "laque à ongles",
  "couche de base",
  "couche de finition",
  "durcisseur",
  // German, Swedish, Dutch, Danish, Norwegian
  "nagellack",
  "lack",
  "überlack",
  "unterlack",
  "klarlack",
  "nagelhärter",
  "nagellak",
  "neglelak",
  "neglelakk",
  // Spanish, Portuguese, Italian, Polish
  "esmalte",
  "esmalte de uñas",
  "esmalte para uñas",
  "esmalte de unhas",
  "laca de uñas",
  "pintauñas",
  "verniz",
  "verniz de unhas",
  "smalto",
  "smalto per unghie",
  "lakier",
  "lakier do paznokci",
];

/**
 * Finish words printed on labels that the finish catalog has no type or alias for, with the
 * unambiguous translations ("mat", "mate" and "nacre" are left out: they are English name words).
 */
const EXTRA_FINISH_LABEL_NAMES: readonly string[] = [
  "chrome",
  "foil",
  "iridescent",
  "reflective",
  "pearlescent",
  "matt",
  "holographique",
  "holografisch",
  "holográfico",
  "olografico",
  "pailleté",
  "paillettes",
  "glitzer",
  "brillantina",
  "purpurina",
  "irisé",
  "métallisé",
  "métallique",
  "metallisch",
  "metálico",
  "metallizzato",
  "magnétique",
  "magnetisch",
  "magnético",
];

/**
 * Marketing words. Around a product phrase they are label text ("Vegan Nail Polish", "Glossy Top
 * Coat", "10 Free Nail Lacquer"); without one they are left alone ("Free Spirit", "Shine On").
 */
const MARKETING_LABEL_NAMES: readonly string[] = [
  "vegan",
  "glossy",
  "gloss",
  "high gloss",
  "shine",
  "shiny",
  "high shine",
  "quick dry",
  "quick drying",
  "fast dry",
  "fast drying",
  "long lasting",
  "long wear",
  "longwear",
  "cruelty free",
  "free",
  "non toxic",
  "breathable",
  "water based",
  "professional",
  "pro",
  "new",
  "ultra",
  "super",
  "extra",
  "premium",
];

/** The catch-all finish type: a category, never a word printed on a label. */
const NON_LABEL_FINISH_NAMES: ReadonlySet<string> = new Set(["other"]);

/** Words that join label phrases ("Shimmer and Glitter"). */
const CONNECTOR_WORDS: ReadonlySet<string> = new Set(["and", "with"]);

/** Words that describe a finish ("Holographic Finish", "Holo Effect"): with one, the text is a description, not a name. */
const DESCRIPTOR_WORDS: ReadonlySet<string> = new Set(["finish", "effect", "effet", "effekt", "efecto"]);

/** Words printed next to a size ("NET 15ML", "Net Wt 0.5 oz", "e 10ml"); label text only when a size was read too. */
const SIZE_WORDS: ReadonlySet<string> = new Set([
  "net",
  "netto",
  "neto",
  "wt",
  "weight",
  "contents",
  "content",
  "contenu",
  "inhalt",
  "vol",
  "volume",
  "approx",
  "us",
  "e",
]);

/**
 * A size or volume in folded text (`foldLabelText`): "15ml", "0.5 fl oz", "0,5 fl. oz.",
 * "0.5 us fl oz", "9 g", and "½ fl oz" (NFKD spells it "1⁄2").
 */
const SIZE_PATTERN =
  /(?<![\p{L}\p{N}])\d+(?:[.,]\d+)?(?:\s*[/⁄]\s*\d+)?\s*(?:u\.?\s?s\.?\s*)?(?:ml|millilit(?:er|re)s?|fl(?:uid)?\.?\s*(?:oz|ounces?)|floz|oz|ounces?|cl|l|g|grams?)(?![\p{L}\p{N}])\.?/gu;

/** Longest label phrase, in words ("shake well before use", "glow in the dark"). */
const MAX_PHRASE_WORDS = 5;

/** The built-in finish names and aliases, for callers without the runtime catalog. */
export function defaultFinishWords(): string[] {
  return [...DEFAULT_FINISH_CATALOG.validNames, ...DEFAULT_FINISH_CATALOG.aliases.keys()];
}

/** Printed text for comparing: lower case, accents folded, apostrophes dropped, "&" read as "and". */
function foldLabelText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’'`]/g, "")
    .replace(/&/g, " and ");
}

/**
 * The words of folded text: runs of letters, digits and marks of any script, so "桜", "Розовый"
 * and "ピンクダイヤモンド" are words like any other (a name need not be written in Latin letters).
 */
function labelWords(folded: string): string[] {
  return folded.split(/[^\p{L}\p{N}\p{M}]+/u).filter((word) => word.length > 0);
}

type LabelPhraseKind = "product" | "finish" | "marketing";

interface LabelPhrase {
  kind: LabelPhraseKind;
  /**
   * Most words the phrase is written with ("glow in the dark" = 4, "holographic" = 1), descriptor
   * and connector words not counted (the alias "holo finish" = 1).
   */
  words: number;
  /** True when the phrase is written with a descriptor word (the finish alias "holo finish"). */
  described: boolean;
}

/** Label phrases by their joined folded words ("top coat" = "topcoat"). */
type LabelLexicon = ReadonlyMap<string, LabelPhrase>;

const KIND_RANK: Record<LabelPhraseKind, number> = { product: 3, finish: 2, marketing: 1 };

/** Every phrase that is label text. A phrase of two kinds is a product before a finish before a marketing word. */
function buildLabelLexicon(finishWords: Iterable<string>): LabelLexicon {
  const lexicon = new Map<string, LabelPhrase>();
  const add = (text: string, kind: LabelPhraseKind) => {
    const words = labelWords(foldLabelText(text));
    const key = words.join("");
    if (key.length === 0) return;
    const described = words.length > 1 && words.some((word) => DESCRIPTOR_WORDS.has(word));
    const counted = Math.max(1, words.filter((word) => !DESCRIPTOR_WORDS.has(word) && !CONNECTOR_WORDS.has(word)).length);
    const existing = lexicon.get(key);
    if (!existing || KIND_RANK[kind] > KIND_RANK[existing.kind]) {
      lexicon.set(key, { kind, words: counted, described });
    } else if (existing.kind === kind) {
      existing.words = Math.max(existing.words, counted);
      existing.described = existing.described || described;
    }
  };
  for (const word of MARKETING_LABEL_NAMES) add(word, "marketing");
  for (const word of finishWords) {
    if (!NON_LABEL_FINISH_NAMES.has(word.trim().toLowerCase())) add(word, "finish");
  }
  for (const word of EXTRA_FINISH_LABEL_NAMES) add(word, "finish");
  for (const key of GENERIC_LABEL_NAMES) add(key, "product");
  for (const word of EXTRA_PRODUCT_LABEL_NAMES) add(word, "product");
  return lexicon;
}

/** The phrase a run of words spells, its plural included ("glitters", "top coats", "jellies", "polishes"). */
function findLabelPhrase(key: string, lexicon: LabelLexicon): LabelPhrase | null {
  const stems = [key];
  if (key.endsWith("ies")) stems.push(`${key.slice(0, -3)}y`);
  if (key.endsWith("es")) stems.push(key.slice(0, -2));
  if (key.endsWith("s")) stems.push(key.slice(0, -1));
  for (const stem of stems) {
    const phrase = lexicon.get(stem);
    if (phrase) return phrase;
  }
  return null;
}

// What one way of splitting a text into label words holds (a bit set, with the count of name words above it).
const HAS_PRODUCT = 1;
const HAS_FINISH = 2;
const HAS_MARKETING = 4;
const HAS_DESCRIPTOR = 8;
const NAME_WORDS_SHIFT = 4;
/** Finish words and numbers a finish-only text needs to be a name on the bottom sticker. */
const FINISH_NAME_MIN_WORDS = 2;

/** How a run of words counts as label text, or null when it is no label word (so the text is a name). */
function classifyLabelSegment(
  segment: readonly string[],
  lexicon: LabelLexicon,
  sizeFound: boolean
): { flags: number; nameWords: number } | null {
  const phrase = findLabelPhrase(segment.join(""), lexicon);
  if (phrase) {
    if (phrase.kind === "product") return { flags: HAS_PRODUCT, nameWords: 0 };
    if (phrase.kind === "marketing") return { flags: HAS_MARKETING, nameWords: 0 };
    // A finish word a read split in two ("Holo graphic") is still one word, and a finish alias
    // written with a descriptor ("holo finish") is a described finish.
    return {
      flags: HAS_FINISH | (phrase.described ? HAS_DESCRIPTOR : 0),
      nameWords: Math.min(segment.length, phrase.words),
    };
  }
  if (segment.length !== 1) return null;
  const word = segment[0];
  if (CONNECTOR_WORDS.has(word)) return { flags: 0, nameWords: 0 };
  if (DESCRIPTOR_WORDS.has(word)) return { flags: HAS_DESCRIPTOR, nameWords: 0 };
  if (/^\p{N}+$/u.test(word)) return { flags: 0, nameWords: 1 };
  if (sizeFound && SIZE_WORDS.has(word)) return { flags: 0, nameWords: 0 };
  return null;
}

function isLabelText(text: string, lexicon: LabelLexicon, bottomSticker: boolean): boolean {
  const folded = foldLabelText(text);
  const withoutSizes = folded.replace(SIZE_PATTERN, " ");
  const sizeFound = withoutSizes !== folded;
  const words = labelWords(withoutSizes);
  // Nothing but sizes, or nothing at all (punctuation): no name.
  if (words.length === 0) return true;

  // splits[i]: every way the first i words split into label words, as what each way holds.
  const splits: Array<Set<number>> = [new Set([0])];
  for (let end = 1; end <= words.length; end += 1) {
    const reached = new Set<number>();
    for (let start = Math.max(0, end - MAX_PHRASE_WORDS); start < end; start += 1) {
      if (splits[start].size === 0) continue;
      const segment = classifyLabelSegment(words.slice(start, end), lexicon, sizeFound);
      if (!segment) continue;
      for (const before of splits[start]) {
        const nameWords = Math.min(FINISH_NAME_MIN_WORDS, (before >> NAME_WORDS_SHIFT) + segment.nameWords);
        reached.add((before & (HAS_PRODUCT | HAS_FINISH | HAS_MARKETING | HAS_DESCRIPTOR)) | segment.flags | (nameWords << NAME_WORDS_SHIFT));
      }
    }
    splits[end] = reached;
  }

  // Label text: every word is a label word, a marketing word only beside a product phrase, and
  // there is a finish, a product or a size among them (numbers or "and" alone are left to the user).
  const label = [...splits[words.length]].filter(
    (split) =>
      (!(split & HAS_MARKETING) || Boolean(split & HAS_PRODUCT))
      && (Boolean(split & (HAS_PRODUCT | HAS_FINISH)) || sizeFound)
  );
  if (label.length === 0) return false;
  if (!bottomSticker || sizeFound || label.some((split) => split & HAS_PRODUCT)) return true;
  // On the bottom sticker, where the name is printed, finish words alone can be the name: two or
  // more of them ("Sheer Glow", "Glitter & Glow", "Glow in the Dark") or one with a number
  // ("Chrome 21"). One finish word, or a described finish ("Holographic Finish"), stays label text.
  const finishName = label.some(
    (split) => !(split & HAS_DESCRIPTOR) && (split >> NAME_WORDS_SHIFT) >= FINISH_NAME_MIN_WORDS
  );
  return !finishName;
}

export interface LabelTextOptions {
  /**
   * True for a name read off the bottom sticker: there a name made only of finish words is kept
   * when it has two or more of them or a number. Product phrases and sizes stay label text.
   */
  bottomSticker?: boolean;
}

/**
 * True when `text` is only label text and so no shade name: nothing but sizes ("NET 15ML",
 * "½ fl oz"), or words that split entirely into finish phrases, product phrases and, beside a
 * product phrase, marketing words ("Vegan Nail Polish"), with "and" / "with", "finish" / "effect"
 * and bare numbers allowed between them. Phrases are whole ("In The Dark" is a name although
 * "glow in the dark" is a finish) and may be plural ("Glitters"). A text with any other word, in
 * any script, is a name: "Holo Taco", "Glitter Bomb", "Matte About You", "Holo 桜".
 */
export function isLabelTextOnly(
  text: string,
  finishWords: Iterable<string> = defaultFinishWords(),
  options: LabelTextOptions = {}
): boolean {
  return isLabelText(text, buildLabelLexicon(finishWords), options.bottomSticker === true);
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
 * The create card's shade name. A name the user typed is theirs and is used as is. Otherwise each
 * read is checked (`isLabelTextOnly`, with the bottom sticker's looser rule for a bottom read) and
 * the first usable read wins in this order: a complete name off the bottom sticker, a complete name
 * off another surface (the box), then the same for names read only in part; within each, the
 * newest photo's (the evidence lists frames newest first). The front never supplies one
 * (`surfaceReadsShadeName`).
 */
export function suggestShadeName(
  evidence: CaptureEvidence,
  finishWords: Iterable<string> = defaultFinishWords()
): SuggestedShadeName {
  const lexicon = buildLabelLexicon(finishWords);
  const typed = evidence.shadeNameTyped ? evidence.shadeName?.trim() : undefined;
  // Evidence built without frames (a test, a caller with only `shadeName`) has the one read.
  const frameReads: CaptureNameRead[] = evidence.nameReads
    ?? (evidence.shadeName && !evidence.shadeNameTyped
      ? [{ text: evidence.shadeName, surface: null, complete: !evidence.shadeNameIncomplete }]
      : []);
  const reads = frameReads.map((read) => ({ ...read, usable: !isLabelText(read.text, lexicon, read.surface === "bottom") }));
  if (typed) return { name: typed, source: "typed", reads };

  const usable = reads.filter((read) => read.usable);
  const pick =
    usable.find((read) => read.complete && read.surface === "bottom")
    ?? usable.find((read) => read.complete)
    ?? usable.find((read) => read.surface === "bottom")
    ?? usable[0];
  return pick ? { name: pick.text.trim(), source: "read", reads } : { name: null, source: null, reads };
}
