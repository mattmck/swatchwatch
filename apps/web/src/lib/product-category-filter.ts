import { PRODUCT_CATEGORIES, toggleInOrder, type ProductCategory } from "swatchwatch-shared";

/** Shared with the Expo app (`packages/shared/src/constants/filter-params.ts`). */
export { parseProductCategoryParam } from "swatchwatch-shared";

/** Add or remove `category`, keeping canonical order. */
export function toggleProductCategory(categories: readonly ProductCategory[], category: ProductCategory): ProductCategory[] {
  return toggleInOrder(categories, category, PRODUCT_CATEGORIES);
}
