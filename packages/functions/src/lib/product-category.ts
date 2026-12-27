/**
 * Product-category classifier (#349, #347; decision D23, plan docs/plan-catalog-hygiene.md §4
 * Phase 3).
 *
 * `docs/queries/catalog-hygiene-audit.sql` is the reference: this applies the same rules in the
 * same order, and the two must never disagree. To change a rule, change the audit query first,
 * re-review its section 6 samples, then mirror it here (tests/product-category.unit.test.cjs is
 * built from those samples).
 *
 * Text, all lower-cased:
 *   strong  the shade name + color name + every linked source product's title and product type
 *   all     strong + the products' tags, with `_`/`-` runs turned into spaces
 *
 * Rules, first match wins:
 *   1. accessory  a tool/accessory word in the STRONG text (never free-form tags: Holo Taco tags a
 *                 magnetic polish `magnetic-wand`; ambiguous words such as charm/plate/jewels/foils only when
 *                 the product has a product type that names no polish), a product type that names
 *                 nail art and no polish (stickers, tattoos, chrome powders), or an explicit accessory
 *                 type tag (`nail-tool`, `type:nail-tool`, `type:accessories`, `merchandise`, ...) on a
 *                 product whose text names no top or base coat;
 *                 also a listing that names no shade (#622: mystery bag/polish/overpour, grab bag,
 *                 "Donation $1 ...", a title that starts with "Custom Polish"), matched per field,
 *                 not across the joined text;
 *                 also a multi-polish set or bundle (evidence `set`): set wording in the strong text
 *                 (bundle, duo, trio, quad, gift set, advent calendar, countdown box, full collection,
 *                 "3-pack", ...; stock notes such as "(FINAL 3 BOTTLES)" are dropped first; ignored after
 *                 "... Nail/Holographic Polish - ", where Dam names the release a single shade belongs to:
 *                 "... Blue Shimmer Nail Polish - 10th Anniversary Trio"), a name, title or product type
 *                 with no " - " part that ENDS in
 *                 set(s)/collection (Dam names single shades "Ox - ... - Chinese Zodiac Collection"),
 *                 or a whole set tag
 *                 (`bundle`, `bundles-sets`, `collection-set`, `gift-set`, ...). Sets are not single
 *                 polishes, so they are kept out of the catalog like accessories;
 *   2. topper     `topper` among the finishes or detected finishes, or the word topper(s) anywhere
 *                 (tags included), so it beats coat wording (Holo Taco files flakie toppers under
 *                 product type "Top Coat");
 *   3. base_coat  base coat, ridge filler, primer, bonder, bond;
 *   4. top_coat   top coat, sealer, sealant, quick dry top;
 *   5. treatment  treatment, strengthener, hardener, cuticle oil, cuticle, growth serum, nail recovery;
 *                 never from the phrase "treatment + color" (Orly's Breathable line is polish), nor from the tags
 *                 alone when the product is tagged or named breathable and its type names a polish;
 *                 rules 3–5 run over the strong text first, then over the tags (a "Top Coat"
 *                 title beats a "Top & Base Coat" tag);
 *   6. color      everything else.
 * Words match whole (`\b`, like Postgres `\m … \M`), case-insensitively.
 */
import type { ProductCategory } from "swatchwatch-shared";

/** Which signal decided the category; null for the `color` default. */
export type ProductCategoryEvidence = "text" | "type-tag" | "set" | "finish" | "tag" | "legacy-tag" | null;

export interface ProductCategoryResult {
  category: ProductCategory;
  evidence: ProductCategoryEvidence;
}

/** One linked source product (title, product type, tags), as the audit reads it. */
export interface ProductCategorySourceProduct {
  title?: string | null;
  productType?: string | null;
  tags?: readonly string[] | null;
}

export interface ProductCategoryInput {
  shadeName?: string | null;
  colorName?: string | null;
  finishes?: readonly string[] | null;
  detectedFinishes?: readonly string[] | null;
  products?: readonly ProductCategorySourceProduct[] | null;
}

/**
 * Accessory words that are unambiguous in a shade name, title or product type. "Stamping" before
 * polish/lacquer/creme/sauce is a polish ("Maniology - Stamping Nail Polish - Luna", #631).
 */
const ACCESSORY_REGEX =
  /\b(?:stamp(?:er|ers)?|stamping(?![ -](?:nail )?(?:polish(?:es)?|lacquers?|cr[eè]mes?|sauces?)\b)|plates|(?:image|nail) plate|buffers?|files?|brush(?:es)?|tools?|charms|nail (?:art )?charm|decals?|stickers?|kits?|stencils?|lamps|(?:uv|led|gel|nail|curing|maxi) lamp|magnets?|pushers?|clippers?|nippers?|removers?|wipes?|dehydrators?|gift ?cards?|gift[ -]?box(?:es)?|accessor(?:y|ies)|merch(?:andise)?|nail tattoos?|keychains?|t-?shirts?|hoodies?|lip (?:gloss|balms?|scrubs?))\b/;
/**
 * Accessory words that also name polishes ("Crown Jewels", "Good Luxe Charm", "Pickle Plate", "Lava
 * Lamp"). They count only for a product that has a product type none of whose types names a polish.
 */
const AMBIGUOUS_ACCESSORY_REGEX =
  /\b(?:charm|plate|lamp|jewels?|jewelry|studs?|rhinestones?|foils?|tapes?|wands?|racks?|displays?|totes?|samplers?)\b/;
/** Whole tags (after lower-casing) that declare the product type as a tool, accessory or merch. */
const ACCESSORY_TYPE_TAG_REGEX = /^(?:(?:type:)?(?:nail[-_ ]?)?(?:tools?|accessor(?:y|ies))|merch(?:andise)?)$/;
/**
 * A listing that names no shade (#622): mystery bags/polishes/overpours, grab bags, donations, and
 * made-to-order titles that START with "Custom Polish" ("Spice it Up (... Group Custom)" is a real
 * shade). Matched inside ONE field, never across two: a shade named "Mystery" of type "Polish" is a
 * polish. "Mystery" alone never counts ("Mystery Mire", "Mystery Crackle - Jan 2024").
 */
const NO_SHADE_REGEX =
  /^\s*custom polish\b|\b(?:mystery (?:bags?|box(?:es)?|packs?|polish(?:es)?|overpours?|colou?rs|ppu|3d nail art)|(?:grab|surprise|blind) bags?|donation \$\d+)\b/;
/** Phrases for products that are not polish (#622), matched inside one field like `NO_SHADE_REGEX`. */
const OTHER_PRODUCT_REGEX = /\b(?:cuticle scissors|manicure candles?|nail tips|serum shadow|face primer)\b/;
/**
 * Set/bundle wording that never names a single polish ("Heroes Bundle", "Laris' Trio", "Countdown
 * Box Overpours", "Buffer, 3 Pack"). "Bundle of ..." and "duo chrome" are polish names.
 */
const SET_REGEX =
  /\b(?:bundles?(?! of\b)|duos?(?![ -]?chrome)|trios?|quads?|(?:gift|box|mani(?:cure)?)[ -]?sets?|advent calendars?|countdown box(?:es)?|full collection|color pass box(?:es)?|advent overpours?|buy \d+ get \d+|set of \d+|(?:[2-9]|[1-9]\d+)[ -]?(?:pcs?|pieces?|packs?|bottles))\b/;
/**
 * A stock or purchase-limit note ("(FINAL 3 BOTTLES)", "only 3 pcs", "3 bottles left", "limit 2
 * bottles"), dropped before `SET_REGEX`: it says how many are left, not what is sold (#631). Packs
 * and sets are never dropped, so "Last 2 Packs" and "Set of 3 bottles per order" still read as sets.
 */
const STOCK_NOTE_REGEX =
  /\b(?:(?:final|last|only|limit(?:ed to| to| of)?)\s+\d+\s+(?:bottles?|pcs?|pieces?)|(?<!\bset of )\d+\s+(?:bottles?|pcs?|pieces?)\s+(?:left|remaining|available|in stock|per (?:customer|person|order)))\b/g;
/**
 * Dam's single-shade titles: "<name> - <description> Nail Polish - <release set>" (or "Holographic
 * Polish"). Cut at the dash. Not "Gel Polish": Beyond Polish titles bundles "<brand> - Gel Polish -
 * ... Bundle".
 */
const SINGLE_SHADE_RELEASE_NOTE_REGEX = /(\b(?:nail|holographic) polish\b[^-–]*) [-–] .*$/;
/** Glam Polish's single bottles of a trio ("Fang-tastic! - 2025 Limited Edition Halloween Trio"); the trio is a "... Trio Set". */
const TRIO_RELEASE_NOTE_REGEX = / [-–] (?:20\d{2} )?limited edition halloween trio$/;
/**
 * "Set(s)" or "collection" as the LAST word of one name, title or product type, optionally followed
 * by a year or a plural finish word ("Rain Collection 2026", "Light & Bright Collection Cremes") and
 * a bracketed note ("Declassified Tacos Set [003]"). Mid-title they name single shades ("Set On
 * Fire"), "Jet Set" / "Sun Set" / "... To My Collection" are polish names, and a title with " - " parts is a single shade
 * annotated with its collection ("Ox - Brown Shimmer Nail Polish - Chinese Zodiac Collection").
 */
const SET_SUFFIX_REGEX =
  /^(?!.* [-–|] ).*(?<!jet )(?<!sun )(?<!\bmy )\b(?:sets?|collection)(?:\s+(?:(?:19|20)\d{2}|cremes|crèmes|shimmers|glitters|jellies|holos|toppers|polishes|lacquers))?\s*(?:\[[^\]]*\]|\([^)]*\))?\s*$/;
const NAIL_ART_TYPE_REGEX = /\bnail art\b/;
/** Whole tags (after lower-casing) that mark a set or bundle. */
const SET_TAG_REGEX = /^(?:bundles?|sets?|(?:gift|collection|bundles?)[-_ &]*sets?)$/;
const TOPPER_REGEX = /\btoppers?\b/;
const BASE_COAT_REGEX = /\b(?:base ?coats?|basecoats?|ridge filler|primer|bonder|bond)\b/;
const TOP_COAT_REGEX = /\b(?:top ?coats?|topcoats?|sealer|sealant|quick ?dry top)\b/;
/** "Treatment + Color" (Orly's Breathable line) is a polish: the phrase never counts as a treatment. */
const TREATMENT_REGEX =
  /\b(?:treatments?(?! ?(?:\+|&|and|plus) ?colou?rs?\b)|strengthener|hardener|cuticle oil|cuticle|growth serum|nail recovery)\b/;

/** That phrase itself: a polish signal of its own for the connector gate (#910). */
const TREATMENT_AND_COLOR_REGEX = /\btreatments? ?(?:\+|&|and|plus) ?colou?rs?\b/;

const BREATHABLE_REGEX = /\bbreathable\b/;

/**
 * The June (#183/#184) connector tag blocklist minus the coat/treatment words (cuticle, treatment,
 * primer, bond), which are ingested now (D-E). Connector gate only: it rejects, it never classifies
 * a stored shade, so the backfill and the audit query do not use it.
 */
const LEGACY_TAG_BLOCKLIST_REGEX =
  /\b(?:stamp|plate|brush|tool|file|buffer|lamp|decal|sticker|kit|remover|wipe|dehydrator)(?:s|es)?\b/;

/** The legacy polish signal (nail polish / lacquer / varnish / enamel), from `isNailPolish`. */
const POLISH_SIGNAL_REGEX = /\b(?:nail\s*)?(?:polish(?:es)?|lacquers?|varnish(?:es)?|enamels?)\b/;
/**
 * Product types that name a polish without the polish signal: Londontown "Nail Color", Barry M "Nail
 * Paint", Orly "Gel Color", and stores whose whole type is the finish (Painted Polish "Crellies"; not
 * "Holographic Rhinestones").
 * Only for the ambiguous accessory words; the ingestion gate still needs the polish signal.
 */
const COLOR_TYPE_REGEX =
  /\b(?:nail|gel) (?:colou?rs?|paints?)\b|^\s*(?:(?:cr[eè]mes?|crell(?:y|ies)|jell(?:y|ies)|shimmers?|flakies?|holos?|holographics?|multichromes?|thermals?)\b[\s,|/&]*)+$/;
/** A top or base coat named in the text, which an accessory type tag never overrides (LOUD, #631). */
const NAMED_COAT_REGEX = /\b(?:base|top) ?coats?\b/;

function joinText(parts: ReadonlyArray<string | null | undefined>): string {
  return parts.filter((part): part is string => typeof part === "string" && part.trim() !== "").join(" ");
}

function isAccessoryTypeTag(tag: string): boolean {
  return ACCESSORY_TYPE_TAG_REGEX.test(tag.trim().toLowerCase());
}

function hasFinish(finishes: readonly string[] | null | undefined, name: string): boolean {
  return (finishes ?? []).some((finish) => typeof finish === "string" && finish.trim().toLowerCase() === name);
}

/**
 * Whether one of the fields (a name, a title, a product type) says the listing names no shade
 * (`NO_SHADE_REGEX`). The Shopify gate rejects such a product even when a store filter keeps it.
 */
export function namesNoShade(...fields: ReadonlyArray<string | null | undefined>): boolean {
  return fields.some((field) => typeof field === "string" && NO_SHADE_REGEX.test(field.toLowerCase()));
}

/** Classify a shade from its names, finishes and linked source products. Pure. */
export function classifyProductCategory(input: ProductCategoryInput): ProductCategoryResult {
  const products = input.products ?? [];
  const strongText = joinText([
    input.shadeName,
    input.colorName,
    ...products.flatMap((product) => [product.title, product.productType]),
  ]).toLowerCase();
  const tags = products.flatMap((product) => (product.tags ?? []).filter((tag) => typeof tag === "string"));
  const tagText = joinText(tags).toLowerCase().replace(/[_-]+/g, " ");
  const strongSpaced = strongText.replace(/[_-]+/g, " ");
  const allText = joinText([strongSpaced, tagText]);

  const typeText = joinText(products.map((product) => product.productType)).toLowerCase().replace(/[_-]+/g, " ");
  // An explicit nail-art type is never a polish type without a polish word.
  const typedNailArt = NAIL_ART_TYPE_REGEX.test(typeText);
  const typedNonPolish =
    typeText !== "" && !POLISH_SIGNAL_REGEX.test(typeText) && (typedNailArt || !COLOR_TYPE_REGEX.test(typeText));

  const segments = [input.shadeName, input.colorName, ...products.flatMap((product) => [product.title, product.productType])];
  const setText = joinText(
    segments.map((segment) =>
      segment?.toLowerCase().trim().replace(SINGLE_SHADE_RELEASE_NOTE_REGEX, "$1").replace(TRIO_RELEASE_NOTE_REGEX, "")
    )
  ).replace(STOCK_NOTE_REGEX, " ");
  // Sets first, so a set that also names an accessory ("Sticker Gift Set") carries set evidence
  // and the connector skips it even when a store filter keeps it.
  if (
    SET_REGEX.test(setText) ||
    segments.some((segment) => typeof segment === "string" && SET_SUFFIX_REGEX.test(segment.toLowerCase())) ||
    tags.some((tag) => SET_TAG_REGEX.test(tag.trim().toLowerCase()))
  ) {
    return { category: "accessory", evidence: "set" };
  }

  if (
    ACCESSORY_REGEX.test(strongText) ||
    namesNoShade(...segments) ||
    segments.some((segment) => typeof segment === "string" && OTHER_PRODUCT_REGEX.test(segment.toLowerCase()))
  ) {
    return { category: "accessory", evidence: "text" };
  }
  if (typedNonPolish && (AMBIGUOUS_ACCESSORY_REGEX.test(strongText) || typedNailArt)) {
    return { category: "accessory", evidence: "text" };
  }
  if (!NAMED_COAT_REGEX.test(strongSpaced) && tags.some(isAccessoryTypeTag)) {
    return { category: "accessory", evidence: "type-tag" };
  }
  if (hasFinish(input.finishes, "topper") || hasFinish(input.detectedFinishes, "topper")) {
    return { category: "topper", evidence: "finish" };
  }
  if (TOPPER_REGEX.test(allText)) {
    return { category: "topper", evidence: TOPPER_REGEX.test(strongSpaced) ? "text" : "tag" };
  }

  const coatRules: ReadonlyArray<[ProductCategory, RegExp]> = [
    ["base_coat", BASE_COAT_REGEX],
    ["top_coat", TOP_COAT_REGEX],
    ["treatment", TREATMENT_REGEX],
  ];
  // Strong text first, then tags: Cirque tags every coat "Top & Base Coat", and its
  // "Looking Glass Top Coat" title must win over that tag.
  for (const [category, regex] of coatRules) {
    if (regex.test(strongSpaced)) return { category, evidence: "text" };
  }
  // Retailers tag colored breathable polish "Nail Strengthener" / "Nail Treatment" (Orly Breathable,
  // Morgan Taylor Naturals): with a polish type, only the text can make one a treatment. One listing
  // must say both: another listing's polish type says nothing about a breathable treatment (#948).
  const spaced = (text: string | null | undefined) => (text ?? "").toLowerCase().replace(/[_-]+/g, " ");
  const namedBreathable = BREATHABLE_REGEX.test(spaced(joinText([input.shadeName, input.colorName])));
  const breathablePolish = products.some(
    (product) =>
      POLISH_SIGNAL_REGEX.test(spaced(product.productType)) &&
      (namedBreathable ||
        BREATHABLE_REGEX.test(spaced(joinText([product.title, product.productType, ...(product.tags ?? [])]))))
  );
  for (const [category, regex] of coatRules) {
    if (category === "treatment" && breathablePolish) continue;
    if (regex.test(tagText)) return { category, evidence: "tag" };
  }

  return { category: "color", evidence: null };
}

/**
 * The legacy polish signal in a product's type or tags (`nail polish`, `polish`, `lacquer`,
 * `varnish`, `enamel` and their plurals; `nailpolish` too). `_`/`-` count as spaces.
 */
export function hasPolishSignal(productType: string | null | undefined, tags: readonly string[]): boolean {
  const haystack = [productType ?? "", ...tags].join(" ").toLowerCase().replace(/[_-]+/g, " ");
  return POLISH_SIGNAL_REGEX.test(haystack);
}

export interface IngestedProductInput {
  title?: string | null;
  productType?: string | null;
  tags?: readonly string[] | null;
  finishes?: readonly string[] | null;
}

export interface IngestedProductClassification extends ProductCategoryResult {
  /** False for accessories, and for products with neither a polish signal nor a category. */
  accept: boolean;
}

/**
 * The longest product title a connector reads (Shopify's own limit is 255). A longer one is no polish
 * name, and the title rules' patterns get slow on it: 4,000 characters took one of them 10 seconds.
 */
export const MAX_PRODUCT_TITLE_LENGTH = 300;

/**
 * Connector gate (#347): classify one source product and decide whether to ingest it. Accessories
 * are always skipped, and so is a product whose tags hit the June tag blocklist (`legacy-tag`).
 * Otherwise a product is ingested when its type or tags carry a polish signal, when it is a
 * topper, coat or treatment (base coats are often typed "Base Coat" with no polish word; D-E), or
 * when it is called a "Treatment + Color" (Orly's Breathable line has no polish word either).
 */
export function classifyIngestedProduct(input: IngestedProductInput): IngestedProductClassification {
  if ((input.title?.length ?? 0) > MAX_PRODUCT_TITLE_LENGTH) {
    return { category: "accessory", evidence: "text", accept: false };
  }
  const tags = (input.tags ?? []).filter((tag): tag is string => typeof tag === "string");
  const result = classifyProductCategory({
    shadeName: input.title,
    finishes: input.finishes,
    products: [{ productType: input.productType, tags }],
  });
  // A named coat keeps its category over a "tools" type tag, so that tag must not reject it here.
  const namesCoat = NAMED_COAT_REGEX.test(joinText([input.title, input.productType]).toLowerCase().replace(/[_-]+/g, " "));
  const tagText = tags
    .filter((tag) => !(namesCoat && isAccessoryTypeTag(tag)))
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ");
  if (result.category !== "accessory" && LEGACY_TAG_BLOCKLIST_REGEX.test(tagText)) {
    return { category: "accessory", evidence: "legacy-tag", accept: false };
  }
  const treatmentAndColor = TREATMENT_AND_COLOR_REGEX.test(
    joinText([input.title, input.productType, ...tags]).toLowerCase().replace(/[_-]+/g, " ")
  );
  const accept =
    result.category !== "accessory" &&
    (result.category !== "color" || treatmentAndColor || hasPolishSignal(input.productType, tags));
  return { ...result, accept };
}
