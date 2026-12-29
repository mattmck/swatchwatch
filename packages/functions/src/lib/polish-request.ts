/**
 * Validation of what `POST /api/polishes`, `PUT /api/polishes/{id}` and the polish list accept.
 * Pure. The status, price, rating and archive fields have their own rules in `lib/inventory.ts`.
 */
import {
  POLISH_MAX_QUANTITY,
  POLISH_MAX_TAGS,
  POLISH_NAME_MAX_LENGTH,
  POLISH_NOTES_MAX_LENGTH,
  POLISH_TAG_MAX_LENGTH,
  type PolishCreateRequest,
} from "swatchwatch-shared";
import { InventoryValidationError } from "./inventory";

/** The limits the apps' forms know as well (`packages/shared/src/inventory/limits.ts`). */
export { POLISH_MAX_QUANTITY, POLISH_MAX_TAGS, POLISH_NAME_MAX_LENGTH, POLISH_NOTES_MAX_LENGTH, POLISH_TAG_MAX_LENGTH };
export const POLISH_MAX_FINISHES = 50;
/** Longest search text compared with the catalog; the rest is ignored. */
export const SEARCH_TEXT_MAX_LENGTH = 100;
const MAX_LIST_PAGE = 1_000_000;

const HEX_RE = /^#?[0-9a-f]{6}$/i;
const DATE_RE = /^(\d{4}-\d{2}-\d{2})(T[0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?$/i;

const invalid = (message: string) => new InventoryValidationError(message);

function checkText(source: Record<string, unknown>, field: string, maxLength: number): void {
  const value = source[field];
  if (value === undefined || value === null) return;
  if (typeof value !== "string") throw invalid(`${field} must be text`);
  if (value.length > maxLength) throw invalid(`${field} must be at most ${maxLength} characters`);
  // Postgres text cannot hold a NUL character.
  if (value.includes("\u0000")) throw invalid(`${field} contains a character that cannot be saved`);
}

function checkTextList(source: Record<string, unknown>, field: string, maxItems: number, maxLength: number): void {
  const value = source[field];
  if (value === undefined || value === null) return;
  if (!Array.isArray(value)) throw invalid(`${field} must be a list`);
  if (value.length > maxItems) throw invalid(`${field} can have at most ${maxItems} entries`);
  value.forEach((entry, index) => {
    if (typeof entry !== "string") throw invalid(`${field} must be a list of text`);
    checkText({ [field]: value[index] }, field, maxLength);
  });
}

function checkHex(source: Record<string, unknown>, field: string): void {
  const value = source[field];
  if (value === undefined || value === null || value === "") return;
  if (typeof value !== "string" || !HEX_RE.test(value)) {
    throw invalid(`${field} must be a 6-digit hex color such as #E0457B`);
  }
}

function checkDate(source: Record<string, unknown>, field: string): void {
  const value = source[field];
  if (value === undefined || value === null) return;
  const day = typeof value === "string" ? DATE_RE.exec(value)?.[1] : undefined;
  const parsed = day ? new Date(`${day}T00:00:00Z`) : null;
  // toISOString differs for a day the calendar does not have (2026-02-30).
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw invalid(`${field} must be a date in YYYY-MM-DD format`);
  }
}

/**
 * The body as a create/update request, once its fields have the right types and sizes.
 * @throws InventoryValidationError (answered 400) on the first field that does not.
 */
export function parsePolishBody(body: Record<string, unknown>): PolishCreateRequest {
  for (const field of ["brand", "name", "color", "collection", "finish", "size"]) {
    checkText(body, field, POLISH_NAME_MAX_LENGTH);
  }
  checkText(body, "notes", POLISH_NOTES_MAX_LENGTH);
  checkTextList(body, "tags", POLISH_MAX_TAGS, POLISH_TAG_MAX_LENGTH);
  checkTextList(body, "finishes", POLISH_MAX_FINISHES, POLISH_NAME_MAX_LENGTH);
  for (const field of ["vendorHex", "detectedHex", "nameHex"]) checkHex(body, field);
  for (const field of ["purchaseDate", "expirationDate"]) checkDate(body, field);

  if (body.retry !== undefined && typeof body.retry !== "boolean") throw invalid("retry must be true or false");

  if (body.undoAdd !== undefined && typeof body.undoAdd !== "boolean") throw invalid("undoAdd must be true or false");

  if (body.quantityTyped !== undefined && typeof body.quantityTyped !== "boolean") {
    throw invalid("quantityTyped must be true or false");
  }

  const { quantity } = body;
  if (
    quantity !== undefined &&
    quantity !== null &&
    (typeof quantity !== "number" || !Number.isInteger(quantity) || quantity < 0 || quantity > POLISH_MAX_QUANTITY)
  ) {
    throw invalid(`quantity must be a whole number from 0 to ${POLISH_MAX_QUANTITY}`);
  }
  const { addBottle } = body;
  if (addBottle !== undefined && typeof addBottle !== "boolean") throw invalid("addBottle must be true or false");
  if (addBottle && quantity !== undefined && quantity !== null) throw invalid("addBottle cannot be sent with quantity");
  return body as unknown as PolishCreateRequest;
}

/** A positive id written in digits only, or null (also when too large to be an id). */
export function parseIdText(value: string | null | undefined): number | null {
  if (!value || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** A paging parameter: `fallback` when absent or not a number, else kept within 1 and `max`. */
export function parsePagingNumber(value: string | null, fallback: number, max: number = MAX_LIST_PAGE): number {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isNaN(parsed) ? fallback : Math.min(max, Math.max(1, parsed));
}

/** Search text as compared with the catalog: trimmed, no NUL characters, at most `SEARCH_TEXT_MAX_LENGTH`. */
export function searchText(value: string | null | undefined): string {
  return (value ?? "").replaceAll("\u0000", "").trim().slice(0, SEARCH_TEXT_MAX_LENGTH).trim();
}
