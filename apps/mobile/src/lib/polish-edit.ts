/**
 * "Edit details" sheet on the polish detail screen (#109; web: the edit mode of
 * `/polishes/new`): the form state, locale-safe price parsing, validation, the
 * `PUT /api/polishes/{id}` patch (only fields that changed) and the optimistic merge.
 * Pure (no React Native imports) so it is unit-tested directly.
 *
 * Server rules this mirrors (`upsertInventoryItem`, catalog write rule #224): a missing key
 * means "unchanged"; `rating`, `purchaseDate`, `purchasePrice` and `purchaseCurrency` clear with
 * an explicit `null` and notes with an empty string. Brand, shade name, finishes and color are
 * the shared catalog row's, so the form edits them only for the caller's own private
 * `user_submitted` shade (`polish.ownSubmitted`); for every other shade they are not sent.
 */
import {
  formatPrice,
  parsePriceInput,
  POLISH_MAX_QUANTITY,
  POLISH_NAME_MAX_LENGTH,
  POLISH_NOTES_MAX_LENGTH,
  resolvePolishFinishes,
  type FinishName,
  type Polish,
  type PolishStatus,
  type PolishUpdateRequest,
} from "swatchwatch-shared";
import { normalizeHexParam } from "./color-search";
import { clampQuantity, colorNameFor, NOTES_ERROR, QUANTITY_ERROR } from "./manual-add";
import { bottlesText } from "./saved-message";
import { heldBottles, holdsBottles, statusChoicesFor } from "./status";
import { outdatedMessage } from "./status-change";

export { parsePriceInput, startsWithOneBottle } from "swatchwatch-shared";
export { clampQuantity };

/** Currencies offered in the picker (ISO 4217); a saved currency outside the list is added. */
export const CURRENCY_CODES = [
  "USD", "EUR", "GBP", "CAD", "AUD", "NZD", "JPY", "KRW", "CNY", "HKD",
  "SGD", "CHF", "SEK", "NOK", "DKK", "MXN", "BRL", "INR", "ZAR", "PLN",
] as const;

/** Region (from a BCP 47 locale such as `en-GB`) → default currency, for the common cases. */
const REGION_CURRENCY: Record<string, string> = {
  US: "USD", CA: "CAD", GB: "GBP", AU: "AUD", NZ: "NZD", JP: "JPY", KR: "KRW", CN: "CNY", HK: "HKD", SG: "SGD",
  CH: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", MX: "MXN", BR: "BRL", IN: "INR", ZA: "ZAR", PL: "PLN",
  DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", BE: "EUR", AT: "EUR", IE: "EUR", PT: "EUR", FI: "EUR", GR: "EUR",
};

/** Default currency: the one on this polish, else the last one the user saved, else the device locale's, else USD. */
export function defaultCurrency(options: { existing?: string | null; lastUsed?: string | null; locale?: string | null }): string {
  for (const candidate of [options.existing, options.lastUsed]) {
    const code = candidate?.trim().toUpperCase();
    if (code && /^[A-Z]{3}$/.test(code)) return code;
  }
  const region = options.locale?.match(/[-_]([A-Za-z]{2})(?:$|[-_])/)?.[1]?.toUpperCase();
  return (region && REGION_CURRENCY[region]) || "USD";
}

/** The picker's currencies, with `extra` (a saved currency not in the list) first. */
export function currencyOptions(extra?: string | null): string[] {
  const code = extra?.trim().toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) && !(CURRENCY_CODES as readonly string[]).includes(code) ? [code, ...CURRENCY_CODES] : [...CURRENCY_CODES];
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date `YYYY-MM-DD` (no 2026-02-30), not later than `today` when given. */
export function isValidPurchaseDate(value: string, today?: string): boolean {
  const match = YMD_RE.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return false;
  return !today || value <= today;
}

/** "12.50" for an input box from a saved price (always a dot, so it round-trips through `parsePriceInput`). */
export function priceToInput(price: number | null | undefined): string {
  return typeof price === "number" && Number.isFinite(price) ? price.toFixed(2) : "";
}

export interface PolishEditForm {
  /** 0 = unrated, else 1–5. */
  rating: number;
  notes: string;
  status: PolishStatus | null;
  /** Bottles; shown and saved only while `status` is one that holds bottles. */
  quantity: number;
  /** Price text as typed; empty = none. */
  price: string;
  currency: string;
  /** The user tapped the currency; not one that was saved, offered or taken from the price (`isCurrencyChosen`, #1132). */
  currencyTapped: boolean;
  /** `YYYY-MM-DD` as typed; empty = none. */
  purchaseDate: string;
  /** Catalog fields; used (and shown) only when the polish is the caller's own private shade. */
  brand: string;
  name: string;
  /** Color name; optional. */
  colorName: string;
  /** Hex text as typed or picked; empty = none. */
  hex: string;
  /** Finishes in selection order; the first is the primary finish. */
  finishes: FinishName[];
}

export function initialEditForm(polish: Polish, currency: string): PolishEditForm {
  return {
    rating: polish.rating && polish.rating >= 1 && polish.rating <= 5 ? Math.round(polish.rating) : 0,
    notes: polish.notes ?? "",
    status: polish.status ?? null,
    // A wishlist or archived polish holds none, whatever count it kept: one that comes back starts at one.
    quantity: holdsBottles(polish.status) ? clampQuantity(polish.quantity ?? 1) : 1,
    price: priceToInput(polish.purchasePrice),
    currency,
    currencyTapped: false,
    purchaseDate: polish.purchaseDate ? polish.purchaseDate.slice(0, 10) : "",
    brand: polish.brand,
    name: polish.name,
    colorName: polish.color ?? "",
    hex: normalizeHexParam(polish.vendorHex) ?? "",
    finishes: [...resolvePolishFinishes(polish)],
  };
}

/** Whether the currency on the form is the user's own, tapped or saved with the polish as it is now: a price typed with another one leaves it. */
export function isCurrencyChosen(form: Pick<PolishEditForm, "currencyTapped">, polish: Pick<Polish, "purchaseCurrency">): boolean {
  return form.currencyTapped || Boolean(polish.purchaseCurrency);
}

/** Tapping the current star clears the rating (sent as `rating: null` when one was saved). */
export function nextEditRating(current: number, tapped: number): number {
  return current === tapped ? 0 : tapped;
}

export type PolishEditField = "notes" | "price" | "purchaseDate" | "rating" | "quantity" | "brand" | "name" | "hex";
export type PolishEditErrors = Partial<Record<PolishEditField, string>>;

/** Field errors; empty when the form can be saved. `today` bounds the purchase date. */
export function validateEditForm(form: PolishEditForm, polish: Polish, today: string): PolishEditErrors {
  const errors: PolishEditErrors = {};
  if (form.notes.length > POLISH_NOTES_MAX_LENGTH) errors.notes = NOTES_ERROR;
  const price = parsePriceInput(form.price);
  if (!price.ok) errors.price = price.error;
  const date = form.purchaseDate.trim();
  if (date) {
    if (!isValidPurchaseDate(date, today)) errors.purchaseDate = "Use a date like 2026-03-04, no later than today.";
  }
  if (!Number.isInteger(form.rating) || form.rating < 0 || form.rating > 5) errors.rating = "Rating must be 0–5 stars.";
  if (polish.ownSubmitted) {
    if (!form.brand.trim()) errors.brand = "Enter the brand.";
    else if (form.brand.trim().length > POLISH_NAME_MAX_LENGTH) errors.brand = "Brand is too long.";
    if (!form.name.trim()) errors.name = "Enter the shade name.";
    else if (form.name.trim().length > POLISH_NAME_MAX_LENGTH) errors.name = "Shade name is too long.";
    const hex = form.hex.trim();
    if (hex && !normalizeHexParam(hex)) errors.hex = "Use a 6-digit hex such as #C0392B.";
    else if (!hex && normalizeHexParam(polish.vendorHex)) errors.hex = "A saved color can be changed but not removed.";
  }
  if (holdsBottles(form.status) && (!Number.isInteger(form.quantity) || form.quantity < 1 || form.quantity > POLISH_MAX_QUANTITY)) {
    errors.quantity = QUANTITY_ERROR;
  }
  return errors;
}

/** Shown under the shade name when a rename collides with another shade (API `409`). */
export const SHADE_IDENTITY_TAKEN_MESSAGE = "Another shade already has that name";

/**
 * True for the `409 shade_identity_taken` answer of `PUT /api/polishes/{id}` (the new brand +
 * name belongs to another shade; nothing was changed). Duck-typed so this module stays free of
 * the API client.
 */
export function isShadeIdentityTaken(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const { status, body } = err as { status?: unknown; body?: unknown };
  if (status !== 409 || typeof body !== "object" || body === null) return false;
  return (body as { code?: unknown }).code === "shade_identity_taken";
}

export function hasEditErrors(errors: PolishEditErrors): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * The `PUT /api/polishes/{id}` body for a valid form: only what the user changed, which is what differs from the
 * form as it opened on this polish (`opened`). The form shows some values other than they are stored (a count within
 * the limits, a currency for a price that has none), and those are not the user's.
 * `brand` / `name` / `color` are required by the type; for a shared shade the current values
 * go along (brand + name unchanged keeps the edit on this shade, and the API never writes
 * catalog data for it). For the caller's own private shade (`ownSubmitted`) the edited
 * brand / name / color name / hex / finishes go in the same shape the add form sends
 * (`vendorHex`, `finish` = primary, `finishes`). Changing brand or name renames the shade
 * in place on the server (same id), or answers `409 shade_identity_taken` when another shade
 * already has that name (`isShadeIdentityTaken`). Returns null when nothing changed.
 */
export function buildEditPatch(
  form: PolishEditForm,
  polish: Polish,
  opened: PolishEditForm = initialEditForm(polish, polish.purchaseCurrency ?? ""),
): PolishUpdateRequest | null {
  const patch: PolishUpdateRequest = {};
  if (form.rating !== opened.rating) patch.rating = form.rating || null;
  const notes = form.notes.trim();
  if (notes !== opened.notes.trim()) patch.notes = notes;
  const moved = form.status !== null && form.status !== opened.status;
  if (moved) patch.status = form.status!;
  if (holdsBottles(form.status)) {
    if (moved || form.quantity !== opened.quantity) patch.quantity = form.quantity;
    // The API takes the count a polish kept for no count when it comes back; this one was on screen.
    if (moved) patch.quantityTyped = true;
  }
  const parsed = parsePriceInput(form.price);
  const price = parsed.ok ? parsed.value : null;
  const currency = form.currency.trim().toUpperCase();
  const savedPrice = polish.purchasePrice ?? null;
  if (price === null) {
    if (savedPrice !== null) {
      patch.purchasePrice = null;
      patch.purchaseCurrency = null;
    }
  } else if (price !== savedPrice || currency !== opened.currency.trim().toUpperCase()) {
    patch.purchasePrice = price;
    patch.purchaseCurrency = currency;
  }
  const date = form.purchaseDate.trim();
  if (date !== opened.purchaseDate) patch.purchaseDate = date || null;
  const catalog = polish.ownSubmitted ? buildCatalogPatch(form, polish) : null;
  if (Object.keys(patch).length === 0 && !catalog) return null;
  return { brand: polish.brand, name: polish.name, color: polish.color, ...catalog, ...patch };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** Catalog fields of the caller's own private shade that the form changed, or null. */
function buildCatalogPatch(form: PolishEditForm, polish: Polish): PolishUpdateRequest | null {
  const brand = form.brand.trim();
  const name = form.name.trim();
  const hex = normalizeHexParam(form.hex);
  const typedColor = form.colorName.trim();
  const colorChanged = typedColor !== (polish.color ?? "").trim() || (hex !== null && hex !== normalizeHexParam(polish.vendorHex));
  const finishesChanged = !sameList(form.finishes, resolvePolishFinishes(polish));
  const identityChanged = brand !== polish.brand || name !== polish.name;
  if (!identityChanged && !colorChanged && !finishesChanged) return null;

  const patch: PolishUpdateRequest = { brand, name };
  if (colorChanged) {
    patch.color = colorNameFor({ colorName: form.colorName, hex: form.hex, finishes: form.finishes });
    if (hex) patch.vendorHex = hex;
  } else {
    patch.color = polish.color;
  }
  if (finishesChanged) {
    patch.finishes = [...form.finishes];
    if (form.finishes.length > 0) patch.finish = form.finishes[0];
  }
  return patch;
}

/** The polish has everything `patch` says already: an earlier try whose answer was lost got through. */
export function isPatchSaved(now: Polish, patch: PolishUpdateRequest): boolean {
  const saved = applyEditPatch(now, patch);
  const text = (value: string | null | undefined) => (value ?? "").trim();
  return (
    (["brand", "name", "color", "vendorHex", "notes", "purchaseCurrency"] as const).every((key) => text(saved[key]) === text(now[key])) &&
    (["status", "rating", "quantity", "purchasePrice"] as const).every((key) => (saved[key] ?? null) === (now[key] ?? null)) &&
    text(saved.purchaseDate).slice(0, 10) === text(now.purchaseDate).slice(0, 10) &&
    sameList(resolvePolishFinishes(saved), resolvePolishFinishes(now))
  );
}

/** The list a polish is on, with its bottles where the list holds any: what an edit of either replaces. */
export function placeOf(polish: Pick<Polish, "status" | "quantity">): string {
  return holdsBottles(polish.status) ? `${polish.status} ${heldBottles(polish)}` : `${polish.status ?? null}`;
}

/**
 * The draft to go on from when the polish was changed since the sheet was opened with it as `before`:
 * everything the user typed. What they left alone is that of `now`, so that saving does not put an old note
 * or count back. So is a status that the polish can't be moved to from there, and a count that was typed over
 * another one than there is now: the next Save would replace bottles nobody saw here.
 */
export function draftFor(form: PolishEditForm, before: Polish, now: Polish): PolishEditForm {
  const opened = initialEditForm(before, before.purchaseCurrency ?? form.currency);
  const current = initialEditForm(now, now.purchaseCurrency ?? form.currency);
  const typed = Object.fromEntries(
    Object.entries(form).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(opened[key as keyof PolishEditForm])),
  ) as Partial<PolishEditForm>;
  const chosen = form.status !== opened.status && form.status && now.status && statusChoicesFor(now.status).includes(form.status);
  const recount = holdsBottles(now.status) && placeOf(now) !== placeOf(before);
  // A tapped currency counts as typed, also one that is the same as the sheet offered.
  return { ...current, ...typed, ...(form.currencyTapped ? { currency: form.currency } : {}), status: chosen ? form.status : current.status, ...(recount ? { quantity: current.quantity } : {}) };
}

/**
 * When the count or the status was changed on another device since the sheet was opened. Nothing was saved, and
 * the sheet shows the count there is (`draftFor`).
 */
export function changedMeanwhileMessage(now: Pick<Polish, "name" | "status" | "quantity">): string {
  if (!holdsBottles(now.status)) return outdatedMessage(now);
  return `You have ${bottlesText(heldBottles(now))}${now.status === "destash" ? " in Destash" : ""} now: it was changed somewhere else, so nothing was saved. Check the number, then save again.`;
}

/** The polish as it will look once `patch` is saved (optimistic update). */
export function applyEditPatch(polish: Polish, patch: PolishUpdateRequest): Polish {
  const next: Polish = { ...polish };
  if (polish.ownSubmitted) {
    if (patch.brand !== undefined) next.brand = patch.brand;
    if (patch.name !== undefined) next.name = patch.name;
    if (patch.color !== undefined) next.color = patch.color;
    if (patch.vendorHex !== undefined) next.vendorHex = patch.vendorHex;
    if (patch.finishes !== undefined) {
      next.finishes = [...patch.finishes];
      next.finish = patch.finishes[0] ?? undefined;
    }
  }
  if (patch.status !== undefined) next.status = patch.status;
  if (patch.rating !== undefined) next.rating = patch.rating ?? undefined;
  if (patch.notes !== undefined) next.notes = patch.notes ?? undefined;
  if (patch.quantity !== undefined) next.quantity = patch.quantity;
  if (patch.purchasePrice !== undefined) next.purchasePrice = patch.purchasePrice;
  if (patch.purchaseCurrency !== undefined) next.purchaseCurrency = patch.purchaseCurrency;
  if (patch.purchaseDate !== undefined) next.purchaseDate = patch.purchaseDate ?? undefined;
  return next;
}

/** "Paid $12.00 · 2026-03-04", or null when neither a price nor a date is saved. */
export function formatPurchaseLine(
  polish: Pick<Polish, "purchasePrice" | "purchaseCurrency" | "purchaseDate">,
  locale?: string,
): string | null {
  const parts: string[] = [];
  const price = (polish.purchasePrice ?? -1) >= 0 ? formatPrice(polish.purchasePrice, polish.purchaseCurrency, locale) : null;
  if (price) parts.push(`Paid ${price}`);
  const date = polish.purchaseDate?.slice(0, 10);
  if (date && isValidPurchaseDate(date)) parts.push(parts.length ? date : `Bought ${date}`);
  return parts.length ? parts.join(" · ") : null;
}
