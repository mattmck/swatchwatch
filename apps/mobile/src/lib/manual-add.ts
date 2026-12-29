/**
 * Manual "Add a polish" form (#109, #21 remainder; web: `/polishes/new`): route params, form
 * validation, the `POST /api/polishes` body and the client-side add guard for a brand-new shade.
 * Pure (no React Native imports) so it is unit-tested directly.
 */
import {
  COLOR_FAMILY_LABELS,
  classifyColorFamily,
  parseScanPrefill,
  POLISH_MAX_QUANTITY,
  POLISH_NAME_MAX_LENGTH,
  POLISH_NOTES_MAX_LENGTH,
  scanPrefillParams,
  typedName,
  type FinishName,
  type PolishCreateRequest,
  type ScanPrefill,
  type ScanPrefillParam,
} from "swatchwatch-shared";
import { normalizeHexParam } from "./color-search";

/** What the form shares with the web's: its finishes, and the owned polishes like the one typed. */
export { buildFinishOptions, dupesForNewShade, findOwnedSameShade, type FinishOption } from "swatchwatch-shared";

/** Route of the form. */
export const MANUAL_ADD_PATHNAME = "/polishes/new" as const;

/** What the form prefills from its route params. */
export type ManualAddPrefill = ScanPrefill;

type Param = string | string[] | undefined | null;

/** Read the form's route params, dropping anything malformed (same rules as the web). */
export function manualAddPrefillFromParams(params: {
  barcode?: Param;
  barcodeFormat?: Param;
  brand?: Param;
  name?: Param;
  capture?: Param;
  place?: Param;
}): ManualAddPrefill {
  return parseScanPrefill((param) => {
    const value = params[param];
    return Array.isArray(value) ? value[0] : value;
  });
}

/**
 * Route to the form, carrying what is known (web: `manualAddHref`). The barcode is sent with
 * the new polish so the next scan of the bottle matches (remembered for this user only).
 */
export function manualAddRoute(evidence: {
  gtin?: string;
  format?: string;
  brand?: string;
  name?: string;
  captureId?: string | null;
}): {
  pathname: typeof MANUAL_ADD_PATHNAME;
  params: Partial<Record<ScanPrefillParam, string>>;
} {
  return { pathname: MANUAL_ADD_PATHNAME, params: scanPrefillParams(evidence) };
}

export type ManualAddStatus = "owned" | "wishlist";

export interface ManualAddForm {
  brand: string;
  name: string;
  /** Color name ("Red", "Teal"); optional, derived from the hex when empty. */
  colorName: string;
  /** Hex text as typed or picked; empty = no color. */
  hex: string;
  /** Selected finishes in selection order; the first is the primary finish. */
  finishes: FinishName[];
  status: ManualAddStatus;
  /** Bottles (owned only). */
  quantity: number;
  /** 0 = unrated, else 1–5. */
  rating: number;
  notes: string;
}

export function initialManualAddForm(prefill: ManualAddPrefill): ManualAddForm {
  return {
    brand: prefill.brand ?? "",
    name: prefill.name ?? "",
    colorName: "",
    hex: "",
    finishes: [],
    status: "owned",
    quantity: 1,
    rating: 0,
    notes: "",
  };
}

/** Toggle a finish chip, keeping selection order (the first selected stays primary). */
export function toggleFinish(selected: readonly FinishName[], finish: FinishName): FinishName[] {
  return selected.includes(finish) ? selected.filter((f) => f !== finish) : [...selected, finish];
}

/** Clamp the bottle count to 1 to what the API takes. */
export function clampQuantity(quantity: number): number {
  if (!Number.isFinite(quantity)) return 1;
  return Math.max(1, Math.min(POLISH_MAX_QUANTITY, Math.round(quantity)));
}

/** Tapping the current star clears the rating (web form behaviour). */
export function nextRating(current: number, tapped: number): number {
  return current === tapped ? 0 : tapped;
}

export type ManualAddField = "brand" | "name" | "hex" | "quantity" | "rating" | "notes";
export type ManualAddErrors = Partial<Record<ManualAddField, string>>;

/** What the form for a new polish and "Edit details" say about a value the API does not take. */
export const QUANTITY_ERROR = `Bottles must be 1–${POLISH_MAX_QUANTITY.toLocaleString("en-US")}.`;
export const NOTES_ERROR = `Notes are limited to ${POLISH_NOTES_MAX_LENGTH.toLocaleString("en-US")} characters.`;

/** Field errors; empty when the form can be saved. */
export function validateManualAdd(form: ManualAddForm): ManualAddErrors {
  const errors: ManualAddErrors = {};
  if (!form.brand.trim()) errors.brand = "Enter the brand.";
  else if (form.brand.trim().length > POLISH_NAME_MAX_LENGTH) errors.brand = "Brand is too long.";
  if (!form.name.trim()) errors.name = "Enter the shade name.";
  else if (form.name.trim().length > POLISH_NAME_MAX_LENGTH) errors.name = "Shade name is too long.";
  if (form.hex.trim() && !normalizeHexParam(form.hex)) errors.hex = "Use a 6-digit hex such as #C0392B.";
  if (form.status === "owned" && (!Number.isInteger(form.quantity) || form.quantity < 1 || form.quantity > POLISH_MAX_QUANTITY)) {
    errors.quantity = QUANTITY_ERROR;
  }
  if (!Number.isInteger(form.rating) || form.rating < 0 || form.rating > 5) errors.rating = "Rating must be 0–5 stars.";
  if (form.notes.length > POLISH_NOTES_MAX_LENGTH) errors.notes = NOTES_ERROR;
  return errors;
}

export function hasErrors(errors: ManualAddErrors): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * The color name to send: what was typed, else the family label of the hex ("Pink"), else
 * empty (the API stores no color name).
 */
export function colorNameFor(form: Pick<ManualAddForm, "colorName" | "hex" | "finishes">): string {
  const typed = form.colorName.trim();
  if (typed) return typed;
  const hex = normalizeHexParam(form.hex);
  if (!hex) return "";
  const family = classifyColorFamily({ vendorHex: hex, finishes: form.finishes });
  return family ? COLOR_FAMILY_LABELS[family] : "";
}

/**
 * `POST /api/polishes` body for a valid form. `status` is always explicit (D5: ownership is
 * status, never quantity); wishlist rows send no quantity. The scanned barcode goes along so
 * the API learns it for this user (`user_shade_barcode`).
 */
export function buildCreateRequest(form: ManualAddForm, prefill: ManualAddPrefill): PolishCreateRequest {
  const hex = normalizeHexParam(form.hex);
  const notes = form.notes.trim();
  const request: PolishCreateRequest = {
    brand: form.brand.trim(),
    name: form.name.trim(),
    color: colorNameFor(form),
    status: form.status,
  };
  if (hex) request.vendorHex = hex;
  if (form.finishes.length > 0) {
    request.finish = form.finishes[0];
    request.finishes = [...form.finishes];
  }
  if (form.status === "owned") request.quantity = clampQuantity(form.quantity);
  if (form.rating > 0) request.rating = form.rating;
  if (notes) request.notes = notes;
  if (prefill.captureId) request.captureId = prefill.captureId;
  if (prefill.barcode) {
    request.barcode = prefill.barcode;
    if (prefill.barcodeFormat) request.barcodeFormat = prefill.barcodeFormat;
  }
  return request;
}

/** The polish a form names, for telling a repeat of the same add from another one. */
export function namedPolish(form: Pick<ManualAddForm, "brand" | "name">): string {
  return JSON.stringify([typedName(form.brand), typedName(form.name)]);
}

/** "Wishlist instead" from the add guard: the same polish, as a wishlist row. */
export function asWishlistRequest(request: PolishCreateRequest): PolishCreateRequest {
  const { quantity: _quantity, ...rest } = request;
  return { ...rest, status: "wishlist" };
}
