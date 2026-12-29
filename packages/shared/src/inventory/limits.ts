/**
 * What the API takes for a polish (`packages/functions/src/lib/polish-request.ts` checks it), so that the forms of
 * both apps refuse the same and nothing else (#1088). The largest price is `MAX_PURCHASE_PRICE`
 * (`money/typed-price.ts`); the CSV import has limits of its own.
 */

/** Longest brand, polish name, collection, size or color name (the longest in the catalog is 61). */
export const POLISH_NAME_MAX_LENGTH = 200;
export const POLISH_NOTES_MAX_LENGTH = 10_000;
export const POLISH_MAX_TAGS = 100;
export const POLISH_TAG_MAX_LENGTH = 100;
export const POLISH_MAX_QUANTITY = 9_999;
