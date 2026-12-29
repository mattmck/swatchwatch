import { NO_PLACE, parsePlaceFilter } from "../storage-places";

/**
 * What a scan hands to the add form (`/polishes/new` in both apps), as the params of a link (#1088). The barcode
 * is sent with the new polish so that the next scan of the bottle matches (remembered for this user only), and
 * `capture` records the scan's session as added.
 */
export interface ScanPrefill {
  barcode?: string;
  barcodeFormat?: string;
  brand?: string;
  name?: string;
  /** Rapid Add session the form was opened from, recorded as added / wishlisted on save. */
  captureId?: string;
  /** Where the bottle goes (#1117), settled at its scan: a storage place's id, or `none`. */
  place?: string;
}

export type ScanPrefillParam = "barcode" | "barcodeFormat" | "brand" | "name" | "capture" | "place";

/** Longest brand or shade name the form takes over (the API's limit). */
const MAX_NAME_LENGTH = 200;

/** The params that carry what is known of the bottle; nothing for what is not. */
export function scanPrefillParams(evidence: {
  gtin?: string;
  format?: string;
  brand?: string;
  name?: string;
  captureId?: string | null;
  /** Null: nowhere. Left out: as Rapid Add says when the form is opened. */
  placeId?: string | null;
}): Partial<Record<ScanPrefillParam, string>> {
  const params: Partial<Record<ScanPrefillParam, string>> = {};
  if (evidence.gtin) params.barcode = evidence.gtin;
  if (evidence.gtin && evidence.format) params.barcodeFormat = evidence.format;
  const brand = evidence.brand?.trim();
  if (brand) params.brand = brand;
  const name = evidence.name?.trim();
  if (name) params.name = name;
  if (evidence.captureId) params.capture = evidence.captureId;
  if (evidence.placeId !== undefined) params.place = evidence.placeId ?? NO_PLACE;
  return params;
}

/** The params read back; anything malformed is dropped. */
export function parseScanPrefill(get: (param: ScanPrefillParam) => string | null | undefined): ScanPrefill {
  const prefill: ScanPrefill = {};
  const read = (param: ScanPrefillParam) => get(param)?.trim() || undefined;
  const barcode = read("barcode");
  if (barcode && /^\d{8,14}$/.test(barcode)) {
    prefill.barcode = barcode;
    const format = read("barcodeFormat");
    if (format && /^[a-z0-9_]{1,16}$/i.test(format)) prefill.barcodeFormat = format;
  }
  const brand = read("brand");
  if (brand) prefill.brand = brand.slice(0, MAX_NAME_LENGTH);
  const name = read("name");
  if (name) prefill.name = name.slice(0, MAX_NAME_LENGTH);
  const captureId = read("capture");
  if (captureId && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(captureId)) prefill.captureId = captureId;
  const place = parsePlaceFilter(read("place"));
  if (place) prefill.place = place;
  return prefill;
}
