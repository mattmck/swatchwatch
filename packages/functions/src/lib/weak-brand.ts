import { normalizeMatchText } from "swatchwatch-shared";
import { visibleBrandSql } from "./brand-resolve";
import type { CaptureEvidence, CaptureOcrRead } from "./capture-evidence";

/**
 * Catalog brands that weak evidence points at when the session has no brand (#636): a brand read
 * the confidence gate rejected, or a brand the bottom or box text spells. A weak brand never
 * becomes the session brand; it only says which pools an exact name may match in
 * (`matchByWeakBrand`, `lib/bottle-resolver.ts`).
 */
export interface WeakBrand {
  brandId: number;
  name: string;
  source: "low_confidence_read" | "ocr";
}

export interface BrandSpellingRow {
  brandId: string;
  name: string;
  aliases?: string[] | null;
}

/** Every brand the caller ($1 user_id) may see (`visibleBrandSql`) with its aliases; test fixture brands (`__…`) are left out, as in the closed brand list. */
export const BRAND_SPELLINGS_SQL = `SELECT b.brand_id::text AS "brandId",
       b.name_canonical AS name,
       ARRAY(SELECT ba.alias FROM brand_alias ba WHERE ba.brand_id = b.brand_id ORDER BY ba.alias) AS aliases
FROM brand b
WHERE b.name_canonical NOT LIKE '\\_\\_%'
  AND ${visibleBrandSql("$1")}
ORDER BY b.brand_id`;

/** Most words of a line joined when looking for a brand ("The Right Brand Name Co"). */
const MAX_BRAND_WORDS = 5;

/** A line's words as match keys; an apostrophe stays inside its word ("Bee's" is "bees"). */
function wordKeys(line: string): string[] {
  return line
    .split(/[^\p{L}\p{M}\p{N}'’`&]+/u)
    .map((word) => normalizeMatchText(word))
    .filter((key) => key.length > 0);
}

/**
 * The brands whose full name or an alias stands in the OCR text as whole words ("ILNP COSMETICS,
 * INC.", "ILNP.COM", "MANUFACTURED FOR MOONCAT"). Names shorter than `minChars` letters and digits
 * are not looked for, and a photo whose sticker was off the held bottle is not used. More than one
 * brand can come back: a distributor is printed too ("Camelia Beauty LLC" on Le Mini Macaron).
 */
export function findOcrSpelledBrands(
  reads: readonly CaptureOcrRead[],
  brands: readonly BrandSpellingRow[],
  minChars: number
): { brandId: number; name: string }[] {
  const printed = new Set<string>();
  for (const read of reads) {
    if (read.offBottle) continue;
    for (const line of read.lines) {
      const words = wordKeys(line);
      for (let start = 0; start < words.length; start += 1) {
        let run = "";
        for (let end = start; end < Math.min(words.length, start + MAX_BRAND_WORDS); end += 1) {
          run += words[end];
          printed.add(run);
        }
      }
    }
  }
  return brands
    .filter((brand) =>
      [brand.name, ...(brand.aliases ?? [])].some((spelling) => {
        const key = normalizeMatchText(spelling);
        return key.length >= minChars && printed.has(key);
      })
    )
    .map((brand) => ({ brandId: Number(brand.brandId), name: brand.name }))
    .filter((brand) => Number.isSafeInteger(brand.brandId));
}

/** The newest brand read when only its confidence kept it from being the session brand, else null. */
export function lowConfidenceBrandText(evidence: CaptureEvidence, gate: number): string | null {
  const read = evidence.brandRead;
  if (!read || read.source !== "pipeline") return null;
  return read.confidence > 0 && read.confidence < gate ? read.text : null;
}
