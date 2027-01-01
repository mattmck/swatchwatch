/**
 * Catalog cleanup: merge the duplicate shades a brand has under one name key (#552).
 *
 * Before `shade.name_key` the ingestion lookup compared names by case and spacing only and let a
 * retailer's guessed finishes veto a match, so a retailer or feed listing made a second shade for
 * a polish the brand store had already supplied (ILNP "Curtain Call": 13716 from the brand store,
 * 14476 from a retailer). The lookup is fixed; this job merges the copies that exist.
 *
 * Rules (one brand at a time; `planNameDuplicateMerges` is the pure part):
 * - A group is the brand's `active`, unmerged shades with no product line and one non-empty
 *   `name_key`. Excluded and user-submitted shades are never in a group.
 * - The survivor is the group's one brand-store shade (`catalog_authority = 'brand_store'`).
 *   Several brand-store shades with one key are the store's own listings (a re-release, a second
 *   line): the whole group is skipped and listed for a person to look at.
 * - Of several, only those with a listing from a brand source count (`hasBrandListing`).
 *   `catalog_authority` defaults to 'brand_store', so shades from before listings were recorded (the
 *   dev seed, the first Holo Taco and Mooncat runs, MakeupAPI's Dior copies) carry it with no such
 *   listing: they are copies of the one shade that has it, flagged `no_store_listing`. The listing
 *   is read only to decide between several; a lone brand-store shade survives without one.
 * - With no brand-store shade (or several, none listed by the store) the copies fold into one of
 *   them: a protected shade first (below), then the most holders, then the lowest id.
 * - A shade is never merged away when a user created it or an admin approved it from the review
 *   queue, or when it carries an admin edit (admin category or finishes, a promoted manual-label
 *   hex). It stays and is listed.
 * - Differing vendor codes keep shades apart (`vendorCodesDiffer` over their aliases): a copy
 *   whose codes differ from the survivor's stays, and so do copies whose codes differ from each
 *   other when the survivor has no code to decide between them (OPI's `NLN25` and `ISLN25`).
 * - A copy whose code is a SKU of the survivor's own brand-store listing is that polish, whatever
 *   the survivor's aliases say (China Glaze "Liquid Leather": store SKU `41031`, a retailer's older
 *   code `70576`). A SKU that differs or is missing says nothing, and every other rule still holds.
 * - A copy with another product category than the survivor stays.
 * - One key is not enough to merge two existing shades. A copy stays, and is listed with the
 *   reason, when its name differs from the survivor's by more than case, accents, apostrophes,
 *   punctuation and `&` / `and` (`shadeNameWords`: `Day Dream` beside `Daydream`), when both
 *   shades have a detected hex and the two are further apart than `MERGE_MAX_HEX_DISTANCE`, or
 *   when both have listing product lines (`normalized_json.productLine`) and share none (OPI
 *   "Nail Lacquer" beside "Infinite Shine"). When the survivor has no line (or no hex) to decide,
 *   copies that disagree with each other all stay, like copies with differing codes. A wrong merge
 *   tells a user they own a polish they do not, so every doubt keeps the copy.
 * - A mini the brand store lists as a product of its own ("You're On Sapphire Breathable 11mL") is a
 *   copy of the polish (`sizeOf`, from the store's title rule, `storeOtherSize`): it is grouped by the
 *   name without the size and never the survivor beside a regular bottle. The store itself says what
 *   it is, so its category, color, codes and product line are not compared (each bottle's color was
 *   read from its own photo); the merge is flagged `other_size`. Protected shades and nail photos
 *   still hold. Two minis with no regular bottle merge into the older one. When only a retailer has
 *   the regular bottle, that shade survives and the mini passes the same checks as any other copy.
 * - `approvedPairs` (an admin compared the pictures): the run plans those pairs of shades and nothing
 *   else, and the color rules above do not hold for them; a merge they let through is flagged
 *   `color_approved`. Every other rule still holds, the group still picks the survivor, and a pair
 *   that is no copy and survivor of one group is handed back in `unmatchedPairs`.
 * - A copy also stays when one user has a nail photo on both shades (`nail_photos_on_both`): an
 *   inventory row holds one photo, so the two rows cannot be combined without losing one. The plan
 *   follows photos an earlier copy brings along, so a copy that stays never decides the finish; the
 *   batch step asks again before each merge.
 * - Merges go through `mergeShadeInto` (`sourceKind: "catalog"`): inventory (higher status kept;
 *   quantities are added only when both rows have one status, else the kept status's row decides),
 *   mani log, wear events, aliases (the copy's name becomes one), SKUs and their barcodes, catalog
 *   images, every vendor listing and learned barcodes move; the copy is retired as `excluded` +
 *   `merged` with `merged_into_shade_id`. The job also re-points eval-sample references
 *   (`bottle_eval_sample`, `color_training_sample`; a manual hex label only when the survivor has
 *   none) and shades merged into the copy earlier (`merged_into_shade_id` never points at a
 *   retired row). The survivor's name and category never change, nor do finishes or hexes it has
 *   (#224), and no shade is ever deleted.
 * - An exception to #224, for this job only: a survivor with no finishes takes the copy's
 *   (`copiedFinishes`, flagged `finish_copied`), or a holder of the copy would see the finish
 *   disappear. It keeps `finishes_source = 'rule'`, so the brand store's own can still replace it.
 *   Merged copies that disagree leave it empty (`finishes_disagree`), and so does a list an admin
 *   left empty. `mergeShadeInto` itself never changes the target's catalog data.
 * - Likewise its color (#912): a survivor with no vendor and no detected hex takes one from the copy
 *   (`copiedColor`, flagged `color_copied`), or holders of the copy would see the color disappear:
 *   the detected hex with its provenance, else the vendor hex, else (when it has none of its own)
 *   the guess from the name. The first copy that has one gives it; a hex the survivor has never changes.
 * - The survivor keeps its product image: when it already has a `source_product` swatch, the
 *   copy's product swatch arrives as a `source_gallery` swatch (dropped when the survivor already
 *   links that image), so a retailer's picture never replaces the brand store's and the retailer
 *   stays fill-only on the shade. A survivor without a product image takes the copy's.
 * - Every merge writes an `admin_audit_event` (`shade.catalog_merge`) in the same transaction.
 * A dry run (the default) runs the same statements and rolls them back, so its report is exact.
 * Keyset-paginated over `brand_id` (only brands that have a duplicate group); idempotent.
 */
import type { PoolClient } from "pg";
import {
  HIGH_CONFIDENCE_MAX_DISTANCE,
  MEDIUM_CONFIDENCE_MAX_DISTANCE,
  colorDistance,
  normalizeMatchText,
  shadeNameKey,
  shadeNameWords,
} from "swatchwatch-shared";
import { storeSkuKeys, storeSkusSql, vendorCodeKeys, vendorCodesDiffer } from "./same-name-candidates";
import { mergeShadeInto, nailPhotosOnBoth, type MergeShadeOptions, type MergeShadeOutcome } from "./shade-review";
import { isBrandSourceSql } from "./source-settings";
import { STORE_OTHER_SIZE_PARSERS, storeOtherSize } from "./connectors/shopify-title";

const DEFAULT_BATCH_SIZE = 10;
const MAX_BATCH_SIZE = 100;
/** Pairs of one run, which reads at most two brands per pair and so is always one batch. */
const MAX_APPROVED_PAIRS = 100;
const REQUEST_FIELDS: ReadonlySet<string> = new Set(["afterBrandId", "limit", "dryRun", "approvedPairs"]);
const MERGE_NOTE = "Name-key dedupe (#552)";

/**
 * Two detected hexes further apart than this (plain OKLAB distance, `colorDistance`) are not one
 * polish for this job: 0.10, the shared `MEDIUM_CONFIDENCE_MAX_DISTANCE`. Past it the repo calls
 * two colors "noticeably different", and the same line flags a shade whose vendor and detected
 * hexes disagree. Two photos of one polish usually land within 0.05; the distance is on every
 * planned merge so a person can look at those between 0.05 and 0.10 before a real run.
 */
export const MERGE_MAX_HEX_DISTANCE = MEDIUM_CONFIDENCE_MAX_DISTANCE;

/** Two shade ids, in any order, an admin says are one polish. */
export type ApprovedShadePair = readonly [number, number];

export type CatalogAuthority = "brand_store" | "retailer";

export interface NameDuplicateShadeRow {
  shadeId: number;
  brandId: number;
  brand: string;
  name: string;
  /** `shade.name_key`; for a mini, the key of `sizeOf`. */
  nameKey: string;
  /** Set for a mini: the name of the polish it is another bottle size of. */
  sizeOf?: string | null;
  productCategory: string;
  authority: CatalogAuthority;
  /** A brand source lists the shade; false = `authority` is only the column's default. Unset counts as true. */
  hasBrandListing?: boolean;
  /** Created by a user or approved from the review queue. */
  userShade: boolean;
  /** Admin category or finishes, or a promoted manual-label hex. */
  adminEdit: boolean;
  /** Distinct users with an inventory row for the shade. */
  holders: number;
  /** Every `shade_alias`; only vendor codes are read. */
  aliases: readonly string[];
  /** SKUs of the shade's brand-store listings (`storeSkusSql`); a match only, never a difference. */
  storeSkus?: readonly string[];
  /** Users holding it with `status = 'owned'` (a wrong merge tells them they own the survivor). */
  owners?: number;
  /** `shade.detected_hex`. */
  detectedHex?: string | null;
  /** `shade.vendor_hex`. */
  vendorHex?: string | null;
  /** `shade.name_hex`. */
  nameHex?: string | null;
  /** `shade.finishes`. */
  finishes?: readonly string[];
  /** An admin set the finishes (`finishes_source`), maybe to none on purpose. */
  finishesByAdmin?: boolean;
  /** Users with a nail photo on their inventory row for the shade. */
  photoUserIds?: readonly number[];
  /** Distinct `normalized_json.productLine` of the shade's listings. */
  productLines?: readonly string[];
}

/** A hex the survivor takes from a copy, and which of the copy's it is. */
export interface CopiedColor {
  from: "detected" | "vendor" | "name";
  hex: string;
}

/** What a person needs to see of each side of a planned merge. */
export interface NameDuplicateShadeFacts {
  detectedHex: string | null;
  finishes: string[];
  /** Users with the shade in their inventory, any status. */
  holders: number;
  /** Of those, users who own it. */
  owners: number;
  productLines: string[];
}

export type NameDuplicateMergeReason = "brand_store_shade" | "retailer_copy";

export interface PlannedNameDuplicateMerge {
  brand: string;
  key: string;
  sourceShadeId: number;
  sourceName: string;
  targetShadeId: number;
  targetName: string;
  reason: NameDuplicateMergeReason;
  source: NameDuplicateShadeFacts;
  target: NameDuplicateShadeFacts;
  /** OKLAB distance between the two detected hexes; null when either shade has none. */
  hexDistance: number | null;
  /** The copy's finishes, when the survivor has none and takes them; else null. */
  copiedFinishes: string[] | null;
  /** The copy's color, when the survivor has none and takes it; else null. */
  copiedColor: CopiedColor | null;
  /** What a person should look at before a real run; empty when nothing stands out. */
  review: NameDuplicateReviewFlag[];
}

/**
 * Why a planned merge deserves a look in the dry-run report:
 * - `names_differ`: the two names are not the same text, case and spacing aside (punctuation,
 *   accents or `&` / `and` differ);
 * - `short_key`: the name key has fewer than 4 characters or no letter;
 * - `non_ascii_name`: a name has a character outside ASCII;
 * - `hex_distance`: the detected hexes are further apart than 0.05 (still within the 0.10 limit);
 * - `color_unchecked`: a shade has no detected hex, so the colors were not compared;
 * - `product_line_unchecked`: only one shade has a listing product line;
 * - `store_sku_match`: the shades share no vendor code, but the copy's code is a SKU of the
 *   survivor's brand-store listing;
 * - `owned`: a user owns one of the two shades (their collection changes);
 * - `no_store_listing`: the copy is marked `brand_store` but no brand source lists it (an older
 *   shade; the group was skipped before this was read);
 * - `other_size`: the copy is a mini of the survivor (or both are minis);
 * - `color_approved`: the color check would have kept the copy; the admin approved the pair;
 * - `finish_copied`: the survivor has no finishes and takes the copy's;
 * - `finishes_disagree`: the survivor has no finishes and its copies give different ones, so it
 *   gets none;
 * - `color_copied`: the survivor has no vendor or detected hex and takes the copy's color;
 * - `no_brand_store_shade`: the brand store has no shade of the name, so a copy folds into a copy.
 */
export type NameDuplicateReviewFlag =
  | "names_differ"
  | "short_key"
  | "non_ascii_name"
  | "hex_distance"
  | "color_unchecked"
  | "product_line_unchecked"
  | "store_sku_match"
  | "owned"
  | "no_store_listing"
  | "other_size"
  | "color_approved"
  | "finish_copied"
  | "finishes_disagree"
  | "color_copied"
  | "no_brand_store_shade";

export type NameDuplicateKeepReason =
  | "user_or_approved_shade"
  | "admin_edit"
  | "category_mismatch"
  | "name_differs"
  | "product_line_differs"
  | "color_differs"
  | "vendor_code_differs"
  /** A user has a nail photo on both copies. */
  | "nail_photos_on_both";

/** A same-key shade that stays beside the survivor. */
export interface KeptNameDuplicate {
  brand: string;
  key: string;
  shadeId: number;
  name: string;
  /** The group's survivor it was not merged into. */
  targetShadeId: number;
  reason: NameDuplicateKeepReason;
}

export type NameDuplicateSkipReason = "several_brand_store_shades";

export interface SkippedNameDuplicateGroup {
  brand: string;
  key: string;
  shadeIds: number[];
  reason: NameDuplicateSkipReason;
}

function shadeFacts(row: NameDuplicateShadeRow): NameDuplicateShadeFacts {
  return {
    detectedHex: row.detectedHex ?? null,
    finishes: [...(row.finishes ?? [])],
    holders: row.holders,
    owners: row.owners ?? 0,
    productLines: [...(row.productLines ?? [])],
  };
}

/** OKLAB distance between two shades' detected hexes, unrounded; null without both. */
function hexDistance(a: NameDuplicateShadeRow, b: NameDuplicateShadeRow): number | null {
  const hexA = detectedHexOf(a);
  const hexB = detectedHexOf(b);
  if (hexA === null || hexB === null) return null;
  return colorDistance(hexA, hexB);
}

/** A distance as the report shows it, to 3 places; the merge limit is tested on the exact value. */
function reportedDistance(distance: number | null): number | null {
  return distance === null ? null : Math.round(distance * 1000) / 1000;
}

/** The shade's detected hex when it is a `#rrggbb` value, else null. */
function detectedHexOf(row: NameDuplicateShadeRow): string | null {
  return validHex(row.detectedHex);
}

function validHex(hex: string | null | undefined): string | null {
  return typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex) ? hex : null;
}

/** The color a copy can give a survivor that has no vendor and no detected hex; else null. */
function colorToCopy(row: NameDuplicateShadeRow, target: NameDuplicateShadeRow): CopiedColor | null {
  if (target.vendorHex || target.detectedHex) return null;
  const detected = validHex(row.detectedHex);
  if (detected) return { from: "detected", hex: detected };
  const vendor = validHex(row.vendorHex);
  if (vendor) return { from: "vendor", hex: vendor };
  const name = target.nameHex ? null : validHex(row.nameHex);
  return name ? { from: "name", hex: name } : null;
}

/** Both shades have listing product lines and none in common. */
function productLinesDiffer(a: NameDuplicateShadeRow, b: NameDuplicateShadeRow): boolean {
  const keys = (row: NameDuplicateShadeRow) =>
    new Set((row.productLines ?? []).map((line) => normalizeMatchText(line)).filter((key) => key !== ""));
  const linesA = keys(a);
  const linesB = keys(b);
  if (linesA.size === 0 || linesB.size === 0) return false;
  for (const line of linesA) if (linesB.has(line)) return false;
  return true;
}

function reviewFlags(
  row: NameDuplicateShadeRow,
  target: NameDuplicateShadeRow,
  reason: NameDuplicateMergeReason,
  storeSkuMatch: boolean
): NameDuplicateReviewFlag[] {
  const flags: NameDuplicateReviewFlag[] = [];
  const plain = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
  if (plain(row.sizeOf ?? row.name) !== plain(target.sizeOf ?? target.name)) flags.push("names_differ");
  const key = row.nameKey.replace(/^=/, "");
  if ([...key].length < 4 || !/[a-z]/.test(key)) flags.push("short_key");
  if (/[^\x00-\x7f]/.test(row.name + target.name)) flags.push("non_ascii_name");
  const distance = hexDistance(row, target);
  if (distance === null) flags.push("color_unchecked");
  else if (distance > HIGH_CONFIDENCE_MAX_DISTANCE) flags.push("hex_distance");
  if (((row.productLines ?? []).length === 0) !== ((target.productLines ?? []).length === 0)) {
    flags.push("product_line_unchecked");
  }
  if (storeSkuMatch) flags.push("store_sku_match");
  if ((row.owners ?? 0) > 0 || (target.owners ?? 0) > 0) flags.push("owned");
  // Only a group with several brand-store shades merges one of them away.
  if (row.sizeOf) flags.push("other_size");
  else if (row.authority === "brand_store") flags.push("no_store_listing");
  if (reason === "retailer_copy") flags.push("no_brand_store_shade");
  return flags;
}

/**
 * Gives the finishes of a group's merged copies to a survivor that has none. The copies must name
 * the same finishes (in any order); one with none has no say. Replaces an earlier decision, so the
 * batch step can ask again when a copy it planned stays after all.
 */
function planCopiedFinishes(target: NameDuplicateShadeRow, merges: PlannedNameDuplicateMerge[]): void {
  for (const merge of merges) {
    merge.copiedFinishes = null;
    merge.review = merge.review.filter((flag) => flag !== "finish_copied" && flag !== "finishes_disagree");
  }
  if ((target.finishes ?? []).length > 0 || target.finishesByAdmin) return;
  const named = merges.filter((merge) => merge.source.finishes.length > 0);
  const agree = new Set(named.map((merge) => [...merge.source.finishes].sort().join("\u0000"))).size === 1;
  for (const merge of named) {
    if (agree) merge.copiedFinishes = [...merge.source.finishes];
    merge.review.push(agree ? "finish_copied" : "finishes_disagree");
  }
}

function protectedReason(row: NameDuplicateShadeRow): NameDuplicateKeepReason | null {
  if (row.userShade) return "user_or_approved_shade";
  if (row.adminEdit) return "admin_edit";
  return null;
}

/** One key for a pair, whatever its order. */
function pairKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/**
 * Which same-key shades merge into which. Pure; `rows` are the eligible shades of whole brands.
 * With `approvedPairs` only those pairs are planned or reported, without the color rules.
 */
export function planNameDuplicateMerges(
  rows: readonly NameDuplicateShadeRow[],
  approvedPairs: readonly ApprovedShadePair[] = []
): {
  groups: number;
  merges: PlannedNameDuplicateMerge[];
  kept: KeptNameDuplicate[];
  skipped: SkippedNameDuplicateGroup[];
} {
  const approved = new Set(approvedPairs.map(([a, b]) => pairKey(a, b)));
  const byKey = new Map<string, NameDuplicateShadeRow[]>();
  for (const row of rows) {
    if (!row.nameKey) continue;
    const groupKey = `${row.brandId}\u0000${row.nameKey}`;
    const group = byKey.get(groupKey) ?? [];
    group.push(row);
    byKey.set(groupKey, group);
  }

  let groups = 0;
  const merges: PlannedNameDuplicateMerge[] = [];
  const kept: KeptNameDuplicate[] = [];
  const skipped: SkippedNameDuplicateGroup[] = [];
  for (const unsorted of byKey.values()) {
    if (unsorted.length < 2) continue;
    if (approved.size > 0) {
      const ids = new Set(unsorted.map((row) => row.shadeId));
      if (!approvedPairs.some(([a, b]) => ids.has(a) && ids.has(b))) continue;
    }
    groups += 1;
    const group = [...unsorted].sort((a, b) => a.shadeId - b.shadeId);
    const { brand, nameKey: key } = group[0];

    const allBrandStore = group.filter((row) => row.authority === "brand_store");
    const regular = allBrandStore.filter((row) => !row.sizeOf);
    // Minis only: the oldest stands for the polish. Beside a retailer's regular bottle a mini never
    // does, or the polish its holders know would take the mini's name and picture.
    const minisOnly = group.every((row) => row.sizeOf);
    const markedBrandStore = regular.length > 0 ? regular : minisOnly ? allBrandStore.slice(0, 1) : [];
    // Several: the default authority of older shades proves nothing, a brand source's listing does.
    const brandStore =
      markedBrandStore.length > 1 ? markedBrandStore.filter((row) => row.hasBrandListing !== false) : markedBrandStore;
    if (brandStore.length > 1) {
      skipped.push({ brand, key, shadeIds: group.map((row) => row.shadeId), reason: "several_brand_store_shades" });
      continue;
    }
    const target =
      brandStore[0] ??
      group.filter((row) => minisOnly || !row.sizeOf).sort(
        (a, b) =>
          Number(protectedReason(b) !== null) - Number(protectedReason(a) !== null) ||
          b.holders - a.holders ||
          a.shadeId - b.shadeId
      )[0];
    // The store says a mini is its own polish, not that it is a retailer's copy of the name: beside
    // one, a mini has to pass the checks every other copy does.
    const isStoreSize = (row: NameDuplicateShadeRow) => Boolean(row.sizeOf) && target.authority === "brand_store";
    const reason: NameDuplicateMergeReason = brandStore.length === 1 ? "brand_store_shade" : "retailer_copy";
    const targetCodes = vendorCodeKeys(target.aliases, key);
    const targetSkus = storeSkuKeys(target.storeSkus, key);
    const hasTargetSku = (codes: ReadonlySet<string>) => [...codes].some((code) => targetSkus.has(code));
    const targetWords = shadeNameWords(target.sizeOf ?? target.name);

    const isApproved = (row: NameDuplicateShadeRow) => approved.has(pairKey(row.shadeId, target.shadeId));
    const keep = (row: NameDuplicateShadeRow, why: NameDuplicateKeepReason) =>
      kept.push({ brand, key, shadeId: row.shadeId, name: row.name, targetShadeId: target.shadeId, reason: why });

    // Every same-category copy, protected ones too: what a copy's codes are compared with.
    const copies = group
      .filter((row) => row.shadeId !== target.shadeId && row.productCategory === target.productCategory && !isStoreSize(row))
      .map((row) => ({ row, codes: vendorCodeKeys(row.aliases, key) }));
    const mergeable: Array<{ row: NameDuplicateShadeRow; codes: Set<string> }> = [];
    for (const row of group) {
      if (row.shadeId === target.shadeId) continue;
      if (approved.size > 0 && !isApproved(row)) continue;
      const guarded = protectedReason(row);
      if (guarded) {
        keep(row, guarded);
        continue;
      }
      if (!isStoreSize(row) && row.productCategory !== target.productCategory) {
        keep(row, "category_mismatch");
        continue;
      }
      if (shadeNameWords(row.sizeOf ?? row.name) !== targetWords) {
        keep(row, "name_differs");
        continue;
      }
      if (isStoreSize(row)) {
        mergeable.push({ row, codes: new Set() });
        continue;
      }
      if (productLinesDiffer(row, target)) {
        keep(row, "product_line_differs");
        continue;
      }
      const distance = hexDistance(row, target);
      if (distance !== null && distance > MERGE_MAX_HEX_DISTANCE && !isApproved(row)) {
        keep(row, "color_differs");
        continue;
      }
      const codes = vendorCodeKeys(row.aliases, key);
      if (vendorCodesDiffer(codes, targetCodes) && !hasTargetSku(codes)) {
        keep(row, "vendor_code_differs");
        continue;
      }
      mergeable.push({ row, codes });
    }

    const groupMerges: PlannedNameDuplicateMerge[] = [];
    /** Users with a photo on the survivor once the copies planned so far are merged. */
    const targetPhotoUsers = new Set(target.photoUserIds ?? []);
    for (const { row, codes } of mergeable) {
      // The survivor has no code or store SKU in common with this copy to say which product it is,
      // and another copy (a protected one counts) carries a different code: two products share the
      // name, so this one is not folded in.
      const sharesTargetCode = [...codes].some((code) => targetCodes.has(code));
      const storeSkuMatch = !sharesTargetCode && hasTargetSku(codes);
      const conflicts =
        !isStoreSize(row) && !sharesTargetCode && !storeSkuMatch && copies.some((other) => other.row !== row && vendorCodesDiffer(codes, other.codes));
      if (conflicts) {
        keep(row, "vendor_code_differs");
        continue;
      }
      // The same for product lines and colors: a survivor with no listing line (or no detected
      // hex) cannot say which of two copies it is, so copies that disagree with each other stay.
      const others = copies.filter((other) => other.row !== row);
      if (!isStoreSize(row) && (target.productLines ?? []).length === 0 && others.some((other) => productLinesDiffer(row, other.row))) {
        keep(row, "product_line_differs");
        continue;
      }
      const colorDiffers =
        !isStoreSize(row) &&
        (detectedHexOf(target) === null
          ? others.some((other) => (hexDistance(row, other.row) ?? 0) > MERGE_MAX_HEX_DISTANCE)
          : (hexDistance(row, target) ?? 0) > MERGE_MAX_HEX_DISTANCE);
      if (colorDiffers && !isApproved(row)) {
        keep(row, "color_differs");
        continue;
      }
      if ((row.photoUserIds ?? []).some((userId) => targetPhotoUsers.has(userId))) {
        keep(row, "nail_photos_on_both");
        continue;
      }
      for (const userId of row.photoUserIds ?? []) targetPhotoUsers.add(userId);
      const review = reviewFlags(row, target, reason, storeSkuMatch);
      if (colorDiffers) review.push("color_approved");
      const copiedColor = colorToCopy(row, target);
      if (copiedColor) review.push("color_copied");
      groupMerges.push({
        brand,
        key,
        sourceShadeId: row.shadeId,
        sourceName: row.name,
        targetShadeId: target.shadeId,
        targetName: target.name,
        reason,
        source: shadeFacts(row),
        target: shadeFacts(target),
        hexDistance: reportedDistance(hexDistance(row, target)),
        copiedFinishes: null,
        copiedColor,
        review,
      });
    }
    planCopiedFinishes(target, groupMerges);
    merges.push(...groupMerges);
  }
  merges.sort((a, b) => a.targetShadeId - b.targetShadeId || a.sourceShadeId - b.sourceShadeId);
  kept.sort((a, b) => a.shadeId - b.shadeId);
  skipped.sort((a, b) => a.shadeIds[0] - b.shadeIds[0]);
  return { groups, merges, kept, skipped };
}

export interface NameDuplicateOptions {
  afterBrandId: number;
  limit: number;
  dryRun: boolean;
  adminUserId: number;
  /** Only these pairs, without the color rules; the run ignores the cursor and is one batch. */
  approvedPairs?: readonly ApprovedShadePair[];
}

/** What the merges of a batch did (`applyShadeMerges`). */
export interface ShadeMergeTotals {
  merged: number;
  /** Inventory rows re-pointed to a survivor (the user did not hold it). */
  inventoryRowsMoved: number;
  /** Inventory rows folded into the user's own row for the survivor (the user held both). */
  inventoryRowsCombined: number;
  /** Shades merged into a copy earlier, re-pointed to its survivor. */
  mergeChainsRepointed: number;
  /** Vendor listings (`shade_source_product`) moved to a survivor. */
  listingsMoved: number;
  /** Eval-sample references (bottle eval samples, color training samples) re-pointed. */
  evalSamplesMoved: number;
}

export function emptyMergeTotals(): ShadeMergeTotals {
  return {
    merged: 0,
    inventoryRowsMoved: 0,
    inventoryRowsCombined: 0,
    mergeChainsRepointed: 0,
    listingsMoved: 0,
    evalSamplesMoved: 0,
  };
}

export interface NameDuplicateReport extends ShadeMergeTotals {
  dryRun: boolean;
  scannedBrands: number;
  /** Same-key groups of two or more shades in the scanned brands. */
  duplicateGroups: number;
  mergedIntoBrandStoreShades: number;
  merges: PlannedNameDuplicateMerge[];
  keptShades: KeptNameDuplicate[];
  skippedGroups: SkippedNameDuplicateGroup[];
  /** Approved pairs that are not a copy and the survivor of one duplicate group; nothing was done. */
  unmatchedPairs: { shadeIds: number[] }[];
  /** Pass as `afterBrandId` for the next batch; null when the scan is finished. */
  nextAfterBrandId: number | null;
}

export interface QueryClient {
  query<R extends Record<string, any> = any>(sql: string, params?: any[]): Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface NameDuplicateDb {
  query: QueryClient["query"];
  transaction<T>(callback: (client: QueryClient) => Promise<T>): Promise<T>;
}

export interface NameDuplicateDeps {
  merge: (client: PoolClient, options: MergeShadeOptions) => Promise<MergeShadeOutcome>;
}

export function parseNameDuplicateBody(raw: unknown): Omit<NameDuplicateOptions, "adminUserId"> | string {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // A mistyped `approvedPairs` must not become a run over the whole catalog (#915).
  const unknown = Object.keys(body).filter((key) => !REQUEST_FIELDS.has(key));
  if (unknown.length > 0) return `Unknown field ${unknown.join(", ")}: use ${[...REQUEST_FIELDS].join(", ")}`;
  const afterBrandId = body.afterBrandId ?? 0;
  const limit = body.limit ?? DEFAULT_BATCH_SIZE;
  const dryRun = body.dryRun ?? true;
  if (typeof afterBrandId !== "number" || !Number.isSafeInteger(afterBrandId) || afterBrandId < 0) {
    return "afterBrandId must be a non-negative integer";
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_BATCH_SIZE) {
    return `limit must be an integer between 1 and ${MAX_BATCH_SIZE}`;
  }
  if (typeof dryRun !== "boolean") {
    return "dryRun must be a boolean";
  }
  if (body.approvedPairs === undefined) return { afterBrandId, limit, dryRun };
  const approvedPairs = parseApprovedPairs(body.approvedPairs);
  return typeof approvedPairs === "string" ? approvedPairs : { afterBrandId, limit, dryRun, approvedPairs };
}

/** The `approvedPairs` of a request body, or what is wrong with them. */
export function parseApprovedPairs(pairs: unknown): [number, number][] | string {
  const isShadeId = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
  if (
    !Array.isArray(pairs) ||
    pairs.length < 1 ||
    pairs.length > MAX_APPROVED_PAIRS ||
    !pairs.every((pair) => Array.isArray(pair) && pair.length === 2 && pair.every(isShadeId) && pair[0] !== pair[1])
  ) {
    return `approvedPairs must be 1 to ${MAX_APPROVED_PAIRS} pairs of two different shade ids`;
  }
  return pairs as [number, number][];
}

/** The polish a shade is a mini of: every brand-store product on it is another size. Else null. */
function miniOf(titles: ReadonlyArray<{ source: string; title: string | null }> | null | undefined): string | null {
  const sizes = (titles ?? []).map(({ source, title }) => storeOtherSize(source, title));
  return sizes.length > 0 && sizes.every((size) => size !== null) ? sizes[0]!.name : null;
}

class DryRunRollback extends Error {
  constructor() {
    super("Name-key dedupe dry run (rolled back)");
  }
}

/** SQL predicate: shade `alias` can be in a duplicate group. */
export function eligibleSql(alias: string): string {
  return `${alias}.merged_into_shade_id IS NULL
       AND ${alias}.status = 'active'
       AND ${alias}.product_line_id IS NULL
       AND ${alias}.name_key <> ''`;
}

/**
 * Re-points the eval-sample references `mergeShadeInto` leaves on the retired shade. A shade has
 * at most one manual hex label (`idx_color_training_manual_shade`), so the copy's moves only when
 * the survivor has none; otherwise it stays on the retired row.
 */
async function moveEvalSamples(client: QueryClient, sourceShadeId: number, targetShadeId: number): Promise<number> {
  const bottle = await client.query(`UPDATE bottle_eval_sample SET shade_id = $2 WHERE shade_id = $1`, [
    sourceShadeId,
    targetShadeId,
  ]);
  const training = await client.query(
    `UPDATE color_training_sample AS src
     SET shade_id = $2
     WHERE src.shade_id = $1
       AND (
         src.source_type <> 'manual'
         OR NOT EXISTS (
           SELECT 1 FROM color_training_sample existing
           WHERE existing.shade_id = $2 AND existing.source_type = 'manual'
         )
       )`,
    [sourceShadeId, targetShadeId]
  );
  return (bottle.rowCount ?? 0) + (training.rowCount ?? 0);
}

/**
 * Writes a copy's finishes to a survivor that still has none. False when it has some by now: an
 * earlier copy of the group, which agrees with this one, already gave them.
 */
async function copyFinishes(client: QueryClient, targetShadeId: number, finishes: readonly string[]): Promise<boolean> {
  const updated = await client.query(
    `UPDATE shade
     SET finishes = $2::text[], updated_at = now()
     WHERE shade_id = $1
       AND COALESCE(cardinality(finishes), 0) = 0
       AND finishes_source <> 'admin'`,
    [targetShadeId, finishes]
  );
  return (updated.rowCount ?? 0) > 0;
}

/**
 * Writes a copy's color to a survivor that still has none (`colorToCopy`), with its provenance.
 * False when an earlier copy of the group gave one.
 */
async function copyColor(client: QueryClient, sourceShadeId: number, targetShadeId: number, color: CopiedColor): Promise<boolean> {
  const set = {
    detected: `detected_hex = source.detected_hex,
         detected_hex_confidence = source.detected_hex_confidence,
         detected_hex_method = source.detected_hex_method,
         detected_hex_model = source.detected_hex_model,
         detected_hex_prompt_version = source.detected_hex_prompt_version,
         detected_hex_at = source.detected_hex_at`,
    vendor: `vendor_hex = source.vendor_hex,
         vendor_hex_source = source.vendor_hex_source,
         vendor_hex_set_at = now()`,
    name: `name_hex = source.name_hex`,
  }[color.from];
  const updated = await client.query(
    `UPDATE shade AS target
     SET ${set},
         updated_at = now()
     FROM shade AS source
     WHERE target.shade_id = $2
       AND source.shade_id = $1
       AND NULLIF(target.vendor_hex, '') IS NULL
       AND NULLIF(target.detected_hex, '') IS NULL
       ${color.from === "name" ? "AND NULLIF(target.name_hex, '') IS NULL" : ""}`,
    [sourceShadeId, targetShadeId]
  );
  return (updated.rowCount ?? 0) > 0;
}

/** The `source_product` swatches of a shade (its product image; ingestion keeps one, the newest shows). */
async function productSwatchIds(client: QueryClient, shadeId: number): Promise<number[]> {
  const swatches = await client.query<{ swatchId: string }>(
    `SELECT swatch_id::text AS "swatchId" FROM swatch WHERE shade_id = $1 AND swatch_type = 'source_product' ORDER BY swatch_id`,
    [shadeId]
  );
  return swatches.rows.map((row) => Number(row.swatchId));
}

/**
 * After a merge into a survivor that had a product image: the copy's product swatches that moved
 * become gallery swatches, and one whose image the survivor already links is dropped (the
 * `image_asset` stays). Returns how many swatches were demoted or dropped.
 */
async function keepSurvivorProductImage(
  client: QueryClient,
  movedProductSwatchIds: readonly number[],
  targetShadeId: number
): Promise<number> {
  if (movedProductSwatchIds.length === 0) return 0;
  const demoted = await client.query(
    `UPDATE swatch
     SET swatch_type = 'source_gallery'
     WHERE swatch_id = ANY($1::bigint[])
       AND shade_id = $2
       AND swatch_type = 'source_product'`,
    [movedProductSwatchIds, targetShadeId]
  );
  await client.query(
    `DELETE FROM swatch AS moved
     USING swatch AS existing
     WHERE moved.swatch_id = ANY($1::bigint[])
       AND moved.shade_id = $2
       AND existing.shade_id = moved.shade_id
       AND existing.image_id_original = moved.image_id_original
       AND existing.swatch_id <> moved.swatch_id
       AND (NOT (existing.swatch_id = ANY($1::bigint[])) OR existing.swatch_id < moved.swatch_id)`,
    [movedProductSwatchIds, targetShadeId]
  );
  return demoted.rowCount ?? 0;
}

/**
 * The eligible shades of `brandIds` that share a name key with another of their brand, and every
 * eligible shade of `wholeBrandIds`. Brands in `sizeBrandIds` are also read whole, with the sizes
 * their store lists.
 */
export async function loadShadeRows(
  client: QueryClient,
  {
    brandIds = [],
    sizeBrandIds = [],
    wholeBrandIds = [],
  }: { brandIds?: readonly number[]; sizeBrandIds?: readonly number[]; wholeBrandIds?: readonly number[] }
): Promise<NameDuplicateShadeRow[]> {
  // Locked for the batch (`FOR UPDATE`): the plan reads each shade's protection, and an admin edit
  // saved between this read and the merge would otherwise be retired with the copy.
  const shades = await client.query<{
    shadeId: string;
    brandId: string;
    brand: string;
    name: string;
    nameKey: string;
    productCategory: string;
    authority: string;
    hasBrandListing: boolean;
    userShade: boolean;
    adminEdit: boolean;
    holders: string | number;
    owners: string | number | null;
    aliases: string[] | null;
    storeSkus: string[] | null;
    detectedHex: string | null;
    vendorHex: string | null;
    nameHex: string | null;
    finishes: string[] | null;
    finishesByAdmin: boolean;
    photoUserIds: string[] | null;
    productLines: string[] | null;
    sizeTitles?: { source: string; title: string | null }[] | null;
  }>(
    `SELECT s.shade_id::text AS "shadeId",
            s.brand_id::text AS "brandId",
            b.name_canonical AS brand,
            s.shade_name_canonical AS name,
            s.name_key AS "nameKey",
            s.product_category AS "productCategory",
            s.catalog_authority AS authority,
            EXISTS (
              SELECT 1
              FROM shade_source_product brand_ssp
              JOIN external_product brand_ep ON brand_ep.external_product_id = brand_ssp.external_product_id
              JOIN data_source brand_ds ON brand_ds.data_source_id = brand_ep.data_source_id
              WHERE brand_ssp.shade_id = s.shade_id
                AND ${isBrandSourceSql("brand_ds.metadata")}
            ) AS "hasBrandListing",
            (s.created_by_user_id IS NOT NULL OR s.review_status = 'approved') AS "userShade",
            (s.product_category_source = 'admin' OR s.finishes_source = 'admin' OR s.vendor_hex_source = 'manual_label') AS "adminEdit",
            (SELECT count(DISTINCT ui.user_id) FROM user_inventory_item ui WHERE ui.shade_id = s.shade_id) AS holders,
            (SELECT count(DISTINCT ui.user_id) FROM user_inventory_item ui
             WHERE ui.shade_id = s.shade_id AND ui.status = 'owned') AS owners,
            ARRAY(SELECT sa.alias FROM shade_alias sa WHERE sa.shade_id = s.shade_id ORDER BY sa.alias) AS aliases,
            ${storeSkusSql("s.shade_id")} AS "storeSkus",
            s.detected_hex AS "detectedHex",
            s.vendor_hex AS "vendorHex",
            s.name_hex AS "nameHex",
            s.finishes,
            (s.finishes_source = 'admin') AS "finishesByAdmin",
            ARRAY(
              SELECT DISTINCT ui.user_id::text
              FROM user_inventory_item ui
              JOIN inventory_nail_photo np ON np.inventory_item_id = ui.inventory_item_id
              WHERE ui.shade_id = s.shade_id
            ) AS "photoUserIds",
            ARRAY(
              SELECT DISTINCT btrim(ep.normalized_json ->> 'productLine')
              FROM shade_source_product ssp
              JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
              WHERE ssp.shade_id = s.shade_id
                AND NULLIF(btrim(ep.normalized_json ->> 'productLine'), '') IS NOT NULL
              ORDER BY 1
            ) AS "productLines",
            CASE WHEN s.brand_id = ANY($2::bigint[]) THEN (
              SELECT jsonb_agg(jsonb_build_object('source', size_ds.name, 'title', size_ep.raw_json ->> 'title'))
              FROM shade_source_product size_ssp
              JOIN external_product size_ep ON size_ep.external_product_id = size_ssp.external_product_id
              JOIN data_source size_ds ON size_ds.data_source_id = size_ep.data_source_id
              WHERE size_ssp.shade_id = s.shade_id
                AND ${isBrandSourceSql("size_ds.metadata")}
            ) END AS "sizeTitles"
     FROM shade s
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE s.brand_id = ANY($1::bigint[])
       AND ${eligibleSql("s")}
       AND (
         s.brand_id = ANY($2::bigint[])
         OR s.brand_id = ANY($3::bigint[])
         OR EXISTS (
           SELECT 1 FROM shade o
           WHERE o.brand_id = s.brand_id
             AND o.name_key = s.name_key
             AND o.shade_id <> s.shade_id
             AND ${eligibleSql("o")}
         )
       )
     ORDER BY s.shade_id
     FOR UPDATE OF s`,
    [[...brandIds, ...wholeBrandIds], sizeBrandIds, wholeBrandIds]
  );
  return shades.rows.map((row) => ({ row, sizeOf: miniOf(row.sizeTitles) })).map(({ row, sizeOf }) => ({
    shadeId: Number(row.shadeId),
    brandId: Number(row.brandId),
    brand: row.brand,
    name: row.name,
    nameKey: sizeOf ? shadeNameKey(sizeOf) : row.nameKey,
    sizeOf,
    productCategory: row.productCategory,
    authority: row.authority === "retailer" ? "retailer" : "brand_store",
    hasBrandListing: row.hasBrandListing === true,
    userShade: row.userShade === true,
    adminEdit: row.adminEdit === true,
    holders: Number(row.holders),
    owners: Number(row.owners ?? 0),
    aliases: row.aliases ?? [],
    storeSkus: row.storeSkus ?? [],
    detectedHex: row.detectedHex ?? null,
    vendorHex: row.vendorHex ?? null,
    nameHex: row.nameHex ?? null,
    finishes: row.finishes ?? [],
    finishesByAdmin: row.finishesByAdmin === true,
    photoUserIds: (row.photoUserIds ?? []).map(Number),
    productLines: row.productLines ?? [],
  }));
}

export interface ShadeMergeRunOptions {
  adminUserId: number;
  /** Note on each audit event. */
  note: string;
  /** Review note on the retired shade. */
  mergeNote: (merge: PlannedNameDuplicateMerge) => string;
  merge: NameDuplicateDeps["merge"];
  /** Counters the merges are added to. */
  totals: ShadeMergeTotals;
}

/**
 * Runs planned merges on the locked `rows` they were planned from: moves what `mergeShadeInto`
 * leaves behind, gives a survivor the finishes and color planned for it, and writes the audit
 * events. Call it inside the transaction that loaded the rows.
 */
export async function applyShadeMerges(
  client: QueryClient,
  planned: readonly PlannedNameDuplicateMerge[],
  rows: readonly NameDuplicateShadeRow[],
  options: ShadeMergeRunOptions
): Promise<{
  merges: PlannedNameDuplicateMerge[];
  /** Planned merges that stay after all: a nail photo arrived since the plan. */
  kept: KeptNameDuplicate[];
  changedShadeIds: number[];
  affectedUserIds: number[];
}> {
  const { totals } = options;
  const merges: PlannedNameDuplicateMerge[] = [];
  const kept: KeptNameDuplicate[] = [];

  const changed = new Set<number>();
  const users = new Set<number>();
  const rowById = new Map(rows.map((row) => [row.shadeId, row]));
  /** What each merge did, for its audit event: written once the survivor's finishes are decided. */
  const audits = new Map<PlannedNameDuplicateMerge, Record<string, unknown>>();
  for (const merge of planned) {
    // The plan knows the photos it read; one uploaded since is found here, under the rows' lock.
    if (await nailPhotosOnBoth(client, merge.sourceShadeId, merge.targetShadeId)) {
      kept.push({
        brand: merge.brand,
        key: merge.key,
        shadeId: merge.sourceShadeId,
        name: merge.sourceName,
        targetShadeId: merge.targetShadeId,
        reason: "nail_photos_on_both",
      });
      continue;
    }
    merges.push(merge);
    const targetHadProductImage = (await productSwatchIds(client, merge.targetShadeId)).length > 0;
    const copyProductSwatchIds = targetHadProductImage ? await productSwatchIds(client, merge.sourceShadeId) : [];
    const outcome = await options.merge(client as unknown as PoolClient, {
      sourceShadeId: merge.sourceShadeId,
      targetShadeId: merge.targetShadeId,
      adminUserId: options.adminUserId,
      sourceKind: "catalog",
      // Ownership is the status, never the quantity: a wishlist row must not add a bottle.
      inventoryQuantity: "same_status",
      note: options.mergeNote(merge),
    });
    // Shades merged into the copy earlier follow it, so no merge pointer ends on a retired row.
    const chained = await client.query(`UPDATE shade SET merged_into_shade_id = $2 WHERE merged_into_shade_id = $1 AND shade_id <> $2`, [
      merge.sourceShadeId,
      merge.targetShadeId,
    ]);
    const mergeChainsRepointed = chained.rowCount ?? 0;
    const productImagesDemoted = await keepSurvivorProductImage(client, copyProductSwatchIds, merge.targetShadeId);
    if (merge.copiedColor && !(await copyColor(client, merge.sourceShadeId, merge.targetShadeId, merge.copiedColor))) {
      merge.copiedColor = null;
      merge.review = merge.review.filter((flag) => flag !== "color_copied");
    }
    const evalSamplesMoved = await moveEvalSamples(client, merge.sourceShadeId, merge.targetShadeId);
    audits.set(merge, {
      movedInventoryRows: outcome.movedInventoryRows,
      combinedInventoryRows: outcome.combinedInventoryRows,
      movedSourceProductRows: outcome.movedSourceProductRows,
      movedSkuRows: outcome.movedSkuRows,
      movedSwatchRows: outcome.movedSwatchRows,
      productImagesDemoted,
      evalSamplesMoved,
      mergeChainsRepointed,
    });
    totals.merged += 1;
    totals.inventoryRowsMoved += outcome.movedInventoryRows;
    totals.inventoryRowsCombined += outcome.combinedInventoryRows;
    totals.mergeChainsRepointed += mergeChainsRepointed;
    totals.listingsMoved += outcome.movedSourceProductRows;
    totals.evalSamplesMoved += evalSamplesMoved;
    changed.add(merge.sourceShadeId);
    changed.add(merge.targetShadeId);
    for (const userId of outcome.affectedUserIds) users.add(userId);
  }
  // Finishes last, from the copies that did merge: one kept by a late nail photo has no say (#948).
  for (const targetShadeId of new Set(merges.map((merge) => merge.targetShadeId))) {
    const target = rowById.get(targetShadeId);
    const merged = merges.filter((merge) => merge.targetShadeId === targetShadeId);
    if (target) planCopiedFinishes(target, merged);
    for (const merge of merged) {
      if (merge.copiedFinishes && !(await copyFinishes(client, targetShadeId, merge.copiedFinishes))) {
        merge.copiedFinishes = null;
        merge.review = merge.review.filter((flag) => flag !== "finish_copied");
      }
    }
  }
  for (const merge of merges) {
    await client.query(
      `INSERT INTO admin_audit_event (actor_user_id, target_user_id, action, changes, note)
       VALUES ($1, NULL, 'shade.catalog_merge', $2::jsonb, $3)`,
      [
        options.adminUserId,
        JSON.stringify({
          sourceShadeId: merge.sourceShadeId,
          targetShadeId: merge.targetShadeId,
          sourceName: merge.sourceName,
          targetName: merge.targetName,
          nameKey: merge.key,
          reason: merge.reason,
          ...audits.get(merge),
          hexDistance: merge.hexDistance,
          copiedFinishes: merge.copiedFinishes,
          copiedColor: merge.copiedColor,
          colorApproved: merge.review.includes("color_approved"),
        }),
        options.note,
      ]
    );
  }
  return {
    merges,
    kept,
    changedShadeIds: [...changed].sort((a, b) => a - b),
    affectedUserIds: [...users].sort((a, b) => a - b),
  };
}

export async function runNameDuplicateBatch(
  db: NameDuplicateDb,
  options: NameDuplicateOptions,
  deps: NameDuplicateDeps = { merge: mergeShadeInto }
): Promise<NameDuplicateReport & { changedShadeIds: number[]; affectedUserIds: number[] }> {
  const report: NameDuplicateReport = {
    dryRun: options.dryRun,
    scannedBrands: 0,
    duplicateGroups: 0,
    ...emptyMergeTotals(),
    mergedIntoBrandStoreShades: 0,
    merges: [],
    keptShades: [],
    skippedGroups: [],
    unmatchedPairs: [],
    nextAfterBrandId: null,
  };
  const approvedPairs = options.approvedPairs ?? [];
  const onlyPairs = approvedPairs.length > 0;
  /** Everything not merged, kept or skipped below. */
  const unmatched = () => {
    const seen = new Set([
      ...report.merges.map((merge) => pairKey(merge.sourceShadeId, merge.targetShadeId)),
      ...report.keptShades.map((shade) => pairKey(shade.shadeId, shade.targetShadeId)),
    ]);
    const skipped = report.skippedGroups.map((group) => new Set(group.shadeIds));
    return approvedPairs
      .filter(([a, b]) => !seen.has(pairKey(a, b)) && !skipped.some((ids) => ids.has(a) && ids.has(b)))
      .map((pair) => ({ shadeIds: [...pair] }));
  };
  const nothing = { changedShadeIds: [] as number[], affectedUserIds: [] as number[] };

  // Order by the numeric id (not its text form): the cursor is compared numerically.
  const sizeSources = Object.keys(STORE_OTHER_SIZE_PARSERS);
  const brands = await db.query<{ brandId: string | number; listsSizes?: boolean }>(
    `SELECT d.brand_id AS "brandId", bool_or(d.lists_sizes) AS "listsSizes"
     FROM (
       SELECT s.brand_id, false AS lists_sizes
       FROM shade s
       WHERE s.brand_id > $1
         AND ${eligibleSql("s")}
         AND ($3::bigint[] IS NULL OR s.brand_id IN (SELECT p.brand_id FROM shade p WHERE p.shade_id = ANY($3::bigint[])))
       GROUP BY s.brand_id, s.name_key
       HAVING count(*) > 1
       UNION ALL
       -- A mini's stored name may still carry the size, so its key says nothing: read these brands whole.
       SELECT DISTINCT s.brand_id, true
       FROM shade s
       JOIN shade_source_product size_ssp ON size_ssp.shade_id = s.shade_id
       JOIN external_product size_ep ON size_ep.external_product_id = size_ssp.external_product_id
       JOIN data_source size_ds ON size_ds.data_source_id = size_ep.data_source_id
       WHERE s.brand_id > $1
         AND size_ds.name = ANY($4::text[])
         AND ${eligibleSql("s")}
         AND ($3::bigint[] IS NULL OR s.brand_id IN (SELECT p.brand_id FROM shade p WHERE p.shade_id = ANY($3::bigint[])))
     ) d
     GROUP BY d.brand_id
     ORDER BY d.brand_id
     LIMIT $2`,
    onlyPairs
      ? [0, MAX_APPROVED_PAIRS * 2, approvedPairs.flat(), sizeSources]
      : [options.afterBrandId, options.limit, null, sizeSources]
  );
  const brandIds = brands.rows.map((row) => Number(row.brandId));
  const sizeBrandIds = brands.rows.filter((row) => row.listsSizes === true).map((row) => Number(row.brandId));
  report.scannedBrands = brandIds.length;
  report.nextAfterBrandId = !onlyPairs && brandIds.length === options.limit ? brandIds[brandIds.length - 1] : null;
  if (brandIds.length === 0) return { ...report, unmatchedPairs: unmatched(), ...nothing };

  const apply = async (client: QueryClient) => {
    const rows = await loadShadeRows(client, { brandIds, sizeBrandIds });

    const plan = planNameDuplicateMerges(rows, approvedPairs);
    report.duplicateGroups = plan.groups;
    const outcome = await applyShadeMerges(client, plan.merges, rows, {
      adminUserId: options.adminUserId,
      note: MERGE_NOTE,
      mergeNote: (merge) => `${MERGE_NOTE}: ${merge.reason}`,
      merge: deps.merge,
      totals: report,
    });
    report.merges = outcome.merges;
    report.mergedIntoBrandStoreShades = outcome.merges.filter((merge) => merge.reason === "brand_store_shade").length;
    report.keptShades = [...plan.kept, ...outcome.kept].sort((a, b) => a.shadeId - b.shadeId);
    report.skippedGroups = plan.skipped;
    report.unmatchedPairs = unmatched();
    return { changedShadeIds: outcome.changedShadeIds, affectedUserIds: outcome.affectedUserIds };
  };

  if (!options.dryRun) {
    const outcome = await db.transaction(apply);
    return { ...report, ...outcome };
  }
  try {
    await db.transaction(async (client) => {
      await apply(client);
      throw new DryRunRollback();
    });
  } catch (error) {
    if (!(error instanceof DryRunRollback)) throw error;
  }
  return { ...report, ...nothing };
}
