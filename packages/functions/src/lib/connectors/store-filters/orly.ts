import { classifyIngestedProduct } from "../../product-category.js";
import type { OtherSizeTitle, StoreFilterProduct } from "./types.js";

/**
 * Orly (orlybeauty.com) product filter.
 *
 * The generic gate reads most of the store (1,051 products on 2026-12-26: polish next to gel,
 * press-ons, sets and tools) but misses 42 polishes, so this filter only corrects what the gate is
 * told about a product and asks it again:
 *
 * - The tag `mani-kit-lacquer` marks a polish that can be picked for a kit; its "kit" hit the tag
 *   blocklist. A kit's own tags ("Lacquer Kit", "Terra Nova Kits") still count.
 * - Untyped products (FX Magnetic, Harry Potter) name the polish in the title only.
 * - A collaboration used as the type ("Kwame x ORLY") leaves the `Formula_Breathable` tag.
 *
 * Gel is refused while the source's `includeGel` is off (decision D26). The gate already rejects the
 * gel colors, but takes 12 gel items for a topper, coats and a treatment. The title and type say
 * gel, not the `GELFX` tag: Cuticle Oil+ carries it too and is for any manicure.
 *
 * Everything else the gate already takes, or still rejects, defers to it (null), so sets and tools
 * stay out.
 *
 * Fixture: tests/fixtures/orly-products.json.
 */

const KIT_CHOICE_TAG = "mani-kit-lacquer";
const POLISH_TITLE_REGEX = /\b(?:nail polish|nail tint|matte black polish)\b/i;
// "Gel Color", "Overlay Gel", the store's own "Gels Essentials"; "GELFX No Cleanse Topcoat".
const GEL_REGEX = /\bgel(?:s|fx)?\b/i;
const COLLABORATION_TYPE_REGEX = /\bx orly$/i;
const BREATHABLE_FORMULA_TAG = "formula_breathable";

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** `products.json` sends the tags as a list; a comma-separated string is read too. */
function tagList(value: unknown): string[] {
  const tags = Array.isArray(value) ? value : text(value).split(",");
  return tags.map(text).filter(Boolean);
}

/** Store filter for Orly (OrlyShopify): `false` drops gel, `true` keeps a polish the generic gate misses, else `null`. */
export function isOrlyPolish(
  product: StoreFilterProduct,
  settings: { includeGel: boolean } = { includeGel: false }
): boolean | null {
  const title = text(product.title);
  const type = text(product.product_type);
  if (!settings.includeGel && GEL_REGEX.test(`${title} ${type}`)) {
    return false;
  }
  const allTags = tagList(product.tags);
  if (classifyIngestedProduct({ title, productType: type, tags: allTags }).accept) {
    return null;
  }

  const tags = allTags.filter((tag) => tag.toLowerCase() !== KIT_CHOICE_TAG);
  const namesPolish =
    (type === "" && POLISH_TITLE_REGEX.test(title)) ||
    (COLLABORATION_TYPE_REGEX.test(type) && tags.some((tag) => tag.toLowerCase() === BREATHABLE_FORMULA_TAG));
  const productType = namesPolish ? "Nail Polish" : type;
  return classifyIngestedProduct({ title, productType, tags }).accept ? true : null;
}

/** Title shapes that carry a product line around the shade name; group 1 is the name. */
const LINE_TITLE_REGEXES: readonly RegExp[] = [
  /^(.+?) - (?:ORLY )?FX Magnetic Nail Polish$/i,
  /^Harry Potter (?:Magnetic Nail|Matte Black) Polish - (.+)$/i,
  /^Harry Potter (.+ Prisma) Nail Polish$/i,
  /^Harry Potter (.+) - pH Reactive Nail Tint$/i,
  /^Kwame x ORLY - (.+)$/i,
];

/** The minis: "Nail Lacquers Midi" / "Breathable Treatment + Color Midi" (11 mL) and one .18 oz bottle. */
const MINI_TITLE_REGEXES: readonly RegExp[] = [
  /^(.+?)(?: Breathable)? (11 ?mL)$/i,
  /^(.+?) - Mini (\.18oz) Bottle$/i,
];

/** Orly mini title → the polish and the size ("Star Fire 11ml" → "Star Fire"); null for a regular bottle. */
export function parseOrlyMiniTitle(rawTitle: unknown): OtherSizeTitle | null {
  const title = text(rawTitle).replace(/\s+/g, " ");
  for (const regex of MINI_TITLE_REGEXES) {
    const match = regex.exec(title);
    if (match) return { name: match[1].trim(), size: match[2] };
  }
  return null;
}

/** Orly title → shade name ("Lyra 001 - ORLY FX Magnetic Nail Polish" → "Lyra 001"); null keeps the raw title. */
export function parseOrlyTitle(product: StoreFilterProduct): string | null {
  const title = text(product.title).replace(/™/g, "").replace(/\s+/g, " ").trim();
  const mini = parseOrlyMiniTitle(title);
  if (mini) {
    return mini.name;
  }
  for (const regex of LINE_TITLE_REGEXES) {
    const name = regex.exec(title)?.[1]?.trim();
    if (name) {
      return name;
    }
  }
  return null;
}
