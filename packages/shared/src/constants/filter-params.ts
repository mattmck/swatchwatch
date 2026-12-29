/** The color family and category filters of a link, `?family=red,pink&category=color` (#103, #349, #1088), in both apps. */
import { COLOR_FAMILIES, isColorFamily, type ColorFamily } from "../color/color-family";
import { isProductCategory, PRODUCT_CATEGORIES, type ProductCategory } from "./product-categories";

const partsOf = (value: string | null | undefined) => (value ?? "").split(",").map((part) => part.trim().toLowerCase());

/**
 * Families in canonical `COLOR_FAMILIES` order. Unknown values are dropped (a stale or hand-edited link should not
 * break the page; the API itself answers 400 for them). `gray` is read as `grey`.
 */
export function parseColorFamilyParam(value: string | null | undefined): ColorFamily[] {
  const wanted = new Set<string>(partsOf(value).map((part) => (part === "gray" ? "grey" : part)).filter(isColorFamily));
  return COLOR_FAMILIES.filter((family) => wanted.has(family));
}

const CATEGORY_SPELLINGS: Readonly<Record<string, ProductCategory>> = { topcoat: "top_coat", basecoat: "base_coat", toppers: "topper" };

/** Categories in canonical `PRODUCT_CATEGORIES` order; `top-coat` / `top coat` are read as the API does. Unknown values are dropped. */
export function parseProductCategoryParam(value: string | null | undefined): ProductCategory[] {
  const parts = partsOf(value).map((part) => part.replace(/[\s-]+/g, "_"));
  const wanted = new Set<string>(parts.map((part) => CATEGORY_SPELLINGS[part] ?? part).filter(isProductCategory));
  return PRODUCT_CATEGORIES.filter((category) => wanted.has(category));
}

/** `list` with `value` added or taken out, in `order`. */
export function toggleInOrder<T>(list: readonly T[], value: T, order: readonly T[]): T[] {
  const next = new Set(list);
  if (!next.delete(value)) next.add(value);
  return order.filter((item) => next.has(item));
}
