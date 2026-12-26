/**
 * The candidate rule of the ingestion shade lookup (#552): which of a brand's same-name shades
 * (equal `shade.name_key`) a connector record is materialized onto. Pure.
 *
 * - Vendor codes keep shades apart: when the record carries a vendor code ("NLB83", "ZP1300") and
 *   a candidate has vendor-code aliases none of which equals it, the candidate is another product
 *   (OPI's lacquer `NLN25` and Infinite Shine `ISLN25` share a name) and is never adopted.
 * - The SKUs the brand's own store lists the shade under (`storeSkus`) are positive evidence only:
 *   a candidate with the record's code among them is never kept apart, and is the shade when it is
 *   the only one, before any alias. A SKU that differs, or none, says nothing: many stores' SKUs
 *   are internal numbers, so they never join the codes `vendorCodesDiffer` compares.
 * - Of the rest, a candidate that has the record's vendor code is the shade when it is the only
 *   one that does.
 * - A single candidate is adopted whatever the guessed finishes say: two sources read different
 *   finishes out of their own description text for one polish, and that guess used to make a
 *   second shade.
 * - Several candidates are told apart by their finishes (`finishesFit`, the finish-family check):
 *   exactly one fit is adopted, none creates a new shade, several are ambiguous (the record is
 *   skipped; nothing is picked by guesswork).
 */
import { normalizeMatchText, shadeNameKey } from "swatchwatch-shared";
import { isBrandSourceSql } from "./source-settings";

export interface SameNameCandidate {
  shadeId: number;
  /** The candidate's finishes fit the record's (finish families). */
  finishesFit: boolean;
  /** Every `shade_alias` of the candidate; only vendor codes are read. */
  aliases: readonly string[];
  /** The SKUs of the shade's brand-store listings (`storeSkusSql`), never a retailer's. */
  storeSkus?: readonly string[];
}

export type SameNamePick =
  /** Materialize onto this shade. `by`: how it was told apart. */
  | { outcome: "adopt"; shadeId: number; by: "store_sku" | "vendor_code" | "single" | "finishes" }
  /** No candidate is this product: create a new shade. */
  | { outcome: "none" }
  /** Several candidates fit: skip the record. */
  | { outcome: "ambiguous" };

export interface SameNameDecision {
  pick: SameNamePick;
  /** Candidates left out because their vendor codes differ from the record's. */
  keptApartShadeIds: number[];
}

/**
 * A vendor code as a comparison key, or null when the text does not read as a code: no spaces
 * and at least one digit. Shorter codes count here (`401`, `S86`, `12`), unlike the shared
 * `isVendorCodeAlias` (4+ characters), which the bottle text matcher needs to stay strict: a
 * listing with code `402` must not land on the shade whose code is `401`.
 */
export function vendorCodeKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim();
  if (!code || /\s/.test(code) || !/\d/.test(code)) return null;
  const key = normalizeMatchText(code);
  return key === "" ? null : key;
}

/**
 * A record's own vendor code (`normalized.vendorCode`) as a comparison key. The title parser only
 * emits it for a `#CODE` it read as a code, so it always counts, whatever its shape; null when
 * the record has none.
 */
export function recordVendorCodeKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = normalizeMatchText(value.trim());
  return key === "" ? null : key;
}

/**
 * The vendor codes among a shade's aliases, as comparison keys. An alias that is only another
 * spelling of the shade's own name (`ownNameKey`, its `shade.name_key`) is not a code: after
 * `E=mc^2` is merged into `E = mc²` the survivor has the alias `E=mc^2`, and reading it as a
 * code would keep the next listing with a real code off the shade. A letters-only alias ("ROUGE")
 * is a code only when it is one of the other side's codes (`knownCodes`): a one-word name alias
 * must not count.
 */
export function vendorCodeKeys(
  aliases: readonly string[],
  ownNameKey?: string | null,
  knownCodes?: ReadonlySet<string>
): Set<string> {
  const keys = new Set<string>();
  for (const alias of aliases) {
    let key = vendorCodeKey(alias);
    if (key === null && knownCodes && !/\s/.test(alias.trim())) {
      const known = recordVendorCodeKey(alias);
      if (known !== null && knownCodes.has(known)) key = known;
    }
    if (key === null) continue;
    if (ownNameKey && shadeNameKey(alias) === ownNameKey) continue;
    keys.add(key);
  }
  return keys;
}

/**
 * The brand store's SKUs of a shade as comparison keys. For equality with a code only, never for
 * `vendorCodesDiffer`. Any shape counts, as for a record's own code; one that only respells the
 * shade's name (`ownNameKey`) is not a code.
 */
export function storeSkuKeys(skus: readonly string[] | null | undefined, ownNameKey?: string | null): Set<string> {
  const keys = new Set<string>();
  for (const sku of skus ?? []) {
    const key = recordVendorCodeKey(sku);
    if (key === null || (ownNameKey && shadeNameKey(sku) === ownNameKey)) continue;
    keys.add(key);
  }
  return keys;
}

/**
 * SQL `text[]`: the variant SKUs (`normalized_json.variants[].sku`, stored by the Shopify
 * connectors) of the shade's listings from brand sources. A retailer's or feed's variant SKU is
 * its own stock number and is never read. `shadeIdSql` is the shade's id expression.
 */
export function storeSkusSql(shadeIdSql: string): string {
  return `ARRAY(
                SELECT DISTINCT btrim(sku_variant.value ->> 'sku')
                FROM shade_source_product sku_ssp
                JOIN external_product sku_ep ON sku_ep.external_product_id = sku_ssp.external_product_id
                JOIN data_source sku_ds ON sku_ds.data_source_id = sku_ep.data_source_id
                CROSS JOIN LATERAL jsonb_array_elements(
                  CASE WHEN jsonb_typeof(sku_ep.normalized_json -> 'variants') = 'array'
                       THEN sku_ep.normalized_json -> 'variants' ELSE '[]'::jsonb END
                ) AS sku_variant(value)
                WHERE sku_ssp.shade_id = ${shadeIdSql}
                  AND ${isBrandSourceSql("sku_ds.metadata")}
                  AND NULLIF(btrim(sku_variant.value ->> 'sku'), '') IS NOT NULL
                ORDER BY 1
              )`;
}

/** True when both sides have vendor codes and share none: two products with one name. */
export function vendorCodesDiffer(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const code of a) if (b.has(code)) return false;
  return true;
}

export function pickSameNameCandidate(
  candidates: readonly SameNameCandidate[],
  recordVendorCode: string | null,
  /** The name key the record and every candidate share (see `vendorCodeKeys`). */
  nameKey?: string | null
): SameNameDecision {
  const recordCodes = new Set<string>(recordVendorCode ? [recordVendorCode] : []);
  const coded = candidates.map((candidate) => ({
    candidate,
    codes: vendorCodeKeys(candidate.aliases, nameKey, recordCodes),
    storeSku: recordVendorCode !== null && storeSkuKeys(candidate.storeSkus, nameKey).has(recordVendorCode),
  }));
  const keptApartShadeIds = coded
    .filter(({ codes, storeSku }) => !storeSku && vendorCodesDiffer(recordCodes, codes))
    .map(({ candidate }) => candidate.shadeId);
  let pool = coded.filter(({ candidate }) => !keptApartShadeIds.includes(candidate.shadeId));
  if (pool.length === 0) return { pick: { outcome: "none" }, keptApartShadeIds };

  if (recordVendorCode) {
    // The brand's own SKU outranks an alias: a copy an earlier run made carries the code too.
    const sameSku = pool.filter(({ storeSku }) => storeSku);
    if (sameSku.length === 1) {
      return { pick: { outcome: "adopt", shadeId: sameSku[0].candidate.shadeId, by: "store_sku" }, keptApartShadeIds };
    }
    const sameCode = sameSku.length > 1 ? sameSku : pool.filter(({ codes }) => codes.has(recordVendorCode));
    if (sameCode.length === 1) {
      return { pick: { outcome: "adopt", shadeId: sameCode[0].candidate.shadeId, by: "vendor_code" }, keptApartShadeIds };
    }
    // Several shades carry the code (existing duplicates): only they are in question.
    if (sameCode.length > 1) pool = sameCode;
  }
  if (pool.length === 1) {
    return { pick: { outcome: "adopt", shadeId: pool[0].candidate.shadeId, by: "single" }, keptApartShadeIds };
  }

  const fitting = pool.filter(({ candidate }) => candidate.finishesFit);
  if (fitting.length === 1) {
    return { pick: { outcome: "adopt", shadeId: fitting[0].candidate.shadeId, by: "finishes" }, keptApartShadeIds };
  }
  return { pick: { outcome: fitting.length === 0 ? "none" : "ambiguous" }, keptApartShadeIds };
}
