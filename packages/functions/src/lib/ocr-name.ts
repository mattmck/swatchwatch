import { NAME_MATCH_RULES, buildTextPhrases, isVendorCodeAlias, normalizeMatchText, rankNames } from "swatchwatch-shared";
import type { MatchListEntry } from "swatchwatch-shared";
import type { CaptureOcrRead } from "./capture-evidence";
import { isLabelTextOnly } from "./suggested-shade-name";

/**
 * The pool shades the OCR lines of the bottom and box photos spell (#584). The vision sticker read
 * is often partial ("PARTY" for "Party Fowl") where OCR has the whole line. Only equality counts
 * here; whether a spelled shade matches or is only asked about is `planPoolNameLifts`' decision.
 * Pure.
 */
export interface OcrSpelledShades {
  /** Every pool shade a line, or two adjacent lines joined, spells (its name or a non-code alias). */
  shadeIds: number[];
  /** The catalog names spelled, for the audit. */
  names: string[];
  /** True when every photo that spells one had its own name read off the held bottle (`offBottle`). */
  offBottle: boolean;
  /** Vendor-code-shaped tokens of the lines of the photos on the bottle. */
  codeTokens: string[];
}

export interface OcrSpellingContext {
  /** Shortest normalised name that counts. */
  minChars: number;
  /** The pool's brand names: printed on every bottle, so never a shade name. */
  brandNames: readonly string[];
  /** Normalised collection and finish words of the pool (`frontNonNameWords`). */
  nonNameWords: ReadonlySet<string>;
  finishWords: Iterable<string>;
}

export function findOcrSpelledShades(
  reads: readonly CaptureOcrRead[],
  entries: readonly MatchListEntry[],
  ctx: OcrSpellingContext
): OcrSpelledShades {
  const shadeIds = new Set<number>();
  const names = new Set<string>();
  const codeTokens = new Set<string>();
  let onBottle = false;
  const finishWords = [...ctx.finishWords];
  for (const read of reads) {
    // The reader gives lines no confidence, and their position was judged when the evidence was collected.
    const lines = read.lines.map((text) => ({ text, confidence: 1, x: 0.5, y: 0.5 }));
    const { phrases, tokens } = buildTextPhrases([lines], { region: null, maxJoin: 2 });
    if (!read.offBottle) for (const token of tokens) if (isVendorCodeAlias(token)) codeTokens.add(token);
    const spelled = rankNames(phrases, entries, { minChars: ctx.minChars, brandNames: ctx.brandNames }).filter(
      (row) =>
        row.similarity >= NAME_MATCH_RULES.exactSimilarity &&
        !ctx.nonNameWords.has(row.normalizedName) &&
        !isLabelTextOnly(row.name, finishWords)
    );
    for (const row of spelled) {
      names.add(row.name);
      for (const id of row.shadeIds) shadeIds.add(id);
      if (!read.offBottle) onBottle = true;
    }
  }
  return { shadeIds: [...shadeIds], names: [...names], offBottle: shadeIds.size > 0 && !onBottle, codeTokens: [...codeTokens] };
}

/**
 * True when the sticker read says more than the name the OCR spelled: "TOUCAN TANGO" printed on two
 * lines, for a shade the catalog lacks, spells another shade's "Tango" (bottle eval sample 278).
 * Extra words that are only label text ("Party Fowl 13.2ml") do not count; a read with no word
 * breaks ("TOUCANTANGO") counts when it is more than twice as long as the name.
 */
export function readExtendsName(read: string, name: string, finishWords: Iterable<string>): boolean {
  const nameKey = normalizeMatchText(name);
  if (nameKey.length === 0) return false;
  const words = read
    .split(/[\s\-\u2010-\u2015/|]+/)
    .map((text) => ({ text, key: normalizeMatchText(text) }))
    .filter((word) => word.key.length > 0);
  for (let start = 0; start < words.length; start += 1) {
    let run = "";
    for (let end = start; end < words.length && run.length < nameKey.length; end += 1) {
      run += words[end].key;
      if (run !== nameKey) continue;
      const rest = [...words.slice(0, start), ...words.slice(end + 1)].map((word) => word.text);
      return rest.length > 0 && !isLabelTextOnly(rest.join(" "), finishWords);
    }
  }
  const readKey = words.map((word) => word.key).join("");
  return readKey.includes(nameKey) && readKey.length > 2 * nameKey.length;
}
