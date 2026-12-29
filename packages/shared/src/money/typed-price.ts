/** A price as people type it, for the forms of both apps (#1088). */
import { isCurrencyCode } from "./currency-codes";

/** Largest price `NUMERIC(10,2)` holds; the API checks it (`packages/functions/src/lib/inventory.ts`). */
export const MAX_PURCHASE_PRICE = 99_999_999.99;

/** `currency` is the one typed with the price, or null: none was, or a `$`, which many currencies use. */
export type PriceParse = { ok: true; value: number | null; currency: string | null } | { ok: false; error: string };

export const PRICE_FORMAT_ERROR = "Enter a price such as 12.50.";
const TOO_MANY_DECIMALS = "Use at most 2 decimal places.";

/** Signs read as one currency. Not `$`: USD, CAD, AUD, … all use it. */
const CURRENCY_SIGNS: Readonly<Record<string, string>> = { "€": "EUR", "£": "GBP", "¥": "JPY", "₩": "KRW", "₹": "INR" };

/** The currency a sign alone means ("€" is EUR), or null. */
export function currencyOfSign(sign: string): string | null {
  return Object.hasOwn(CURRENCY_SIGNS, sign) ? CURRENCY_SIGNS[sign] : null;
}

const LETTER_CODE = /^[A-Za-z]{3}$/;
const SIGN = /^\p{Sc}$/u;
const SPACE = /^\s$/;

/** Whether three letters beside a number are a currency. */
type IsCode = (letters: string) => boolean;

/**
 * The amount without the currency around it, and that currency: a 3-letter code before or after it ("USD 9.99",
 * "9.99 usd"), else a sign. `unknownSign`: only a sign that is no one currency is there ("$9"). Index loops instead of a regex with `\s*` keep it linear on the cells of an
 * imported file (CodeQL js/polynomial-redos).
 */
function splitCurrency(typed: string, isCode: IsCode): { amount: string; currency: string | null; unknownSign: boolean } {
  let amount = typed.trim();
  let currency: string | null = null;
  let signs = false;
  const isCodeAt = (letters: string) => LETTER_CODE.test(letters) && isCode(letters);
  if (isCodeAt(amount.slice(0, 3))) {
    currency = amount.slice(0, 3).toUpperCase();
    amount = amount.slice(3);
  } else if (isCodeAt(amount.slice(-3))) {
    currency = amount.slice(-3).toUpperCase();
    amount = amount.slice(0, -3);
  }
  let start = 0;
  let end = amount.length;
  const skip = (char: string) => {
    if (SPACE.test(char)) return true;
    if (!SIGN.test(char)) return false;
    signs = true;
    currency ??= currencyOfSign(char);
    return true;
  };
  while (start < end && skip(amount[start])) start++;
  while (end > start && skip(amount[end - 1])) end--;
  return { amount: amount.slice(start, end), currency, unknownSign: signs && currency === null };
}

/**
 * Parse a typed price without relying on the device locale: `12.50`, `12,50`, `$1,234.56`,
 * `1.234,56` and `1 234,56` all work. Empty = no price (`value: null`). A single comma before exactly
 * three digits groups thousands (`1,500` = 1500). A single point before three digits is refused: it is
 * thousands to some and a slip to others (`12.345`), and a wrong guess is a thousand times off. Several
 * groups (`1.000.000`) are thousands in either style, and anything else is the decimal point (`12,5` = 12.5).
 *
 * A currency sign or 3-letter code before or after the number is read too (`€9`, `9 EUR`). The one reader for the
 * forms and the CSV import (`parseImportPrice`), so the same text means the same in both (#1132). They differ in
 * `isCode` only: a form refuses "9 pcs", the import takes any three letters for a code, as it always did.
 */
export function parsePriceInput(text: string, isCode: IsCode = isCurrencyCode): PriceParse {
  if (!text.trim()) return { ok: true, value: null, currency: null };
  const { amount, currency } = splitCurrency(text, isCode);
  const cleaned = amount.replace(/[\s'’]/g, "");
  if (cleaned.startsWith("-")) return { ok: false, error: "A price can't be negative." };
  if (!/^[\d.,]+$/.test(cleaned) || !/\d/.test(cleaned)) return { ok: false, error: PRICE_FORMAT_ERROR };

  const lastDot = cleaned.lastIndexOf(".");
  const lastComma = cleaned.lastIndexOf(",");
  let integerPart = cleaned;
  let fraction = "";
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    const decimalChar = cleaned[decimalAt];
    const groupChar = decimalChar === "." ? "," : ".";
    const head = cleaned.slice(0, decimalAt);
    fraction = cleaned.slice(decimalAt + 1);
    if (head.includes(decimalChar)) return { ok: false, error: PRICE_FORMAT_ERROR };
    const groups = head.split(groupChar);
    if (!/^[1-9]\d{0,2}$/.test(groups[0]) || groups.slice(1).some((g) => g.length !== 3)) {
      return { ok: false, error: PRICE_FORMAT_ERROR };
    }
    integerPart = groups.join("");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = cleaned.split(sep);
    const last = parts[parts.length - 1];
    if (sep === "." && parts.length === 2 && last.length === 3) {
      return { ok: false, error: `${TOO_MANY_DECIMALS} For thousands, type 1500.` };
    }
    const thousands = parts.length > 2 || (parts.length === 2 && last.length === 3 && /^[1-9]\d{0,2}$/.test(parts[0]));
    if (thousands) {
      if (!/^[1-9]\d{0,2}$/.test(parts[0]) || parts.slice(1).some((p) => p.length !== 3)) {
        return { ok: false, error: PRICE_FORMAT_ERROR };
      }
      integerPart = parts.join("");
    } else {
      integerPart = parts[0];
      fraction = last;
    }
  }
  if (integerPart === "" && fraction === "") return { ok: false, error: PRICE_FORMAT_ERROR };
  if (!/^\d*$/.test(integerPart) || !/^\d*$/.test(fraction)) return { ok: false, error: PRICE_FORMAT_ERROR };
  if (fraction.length > 2) return { ok: false, error: TOO_MANY_DECIMALS };
  const value = Number(`${integerPart || "0"}.${fraction || "0"}`);
  if (!Number.isFinite(value)) return { ok: false, error: PRICE_FORMAT_ERROR };
  if (value > MAX_PURCHASE_PRICE) return { ok: false, error: "That price is too large." };
  return { ok: true, value: Math.round(value * 100) / 100, currency };
}

/** The currency of a form, and whether it is the user's own choice: saved with the polish, typed or tapped. */
export interface FormCurrency {
  currency: string;
  chosen: boolean;
}

const typedCurrency = (price: string): string | null => {
  const parsed = parsePriceInput(price);
  return parsed.ok ? parsed.currency : null;
};

/**
 * The currency of the form for the price as it is typed now: one typed with the price fills it, unless the user
 * chose one. What was filled is taken back, to `offered` (empty on the web, a guess in the app), when the price is
 * emptied or gets a sign that is no one currency: "€9" made "$9" is not euros. A bare "9" after "€9" keeps it.
 */
export function currencyForPrice(price: string, now: FormCurrency, offered = ""): string {
  if (now.chosen) return now.currency;
  const typed = typedCurrency(price);
  if (typed) return typed;
  return !price.trim() || splitCurrency(price, isCurrencyCode).unknownSign ? offered : now.currency;
}

/** What to say under the currency: that it came from the price, or that the price names another one. Else null. */
export function currencyNote(price: string, now: FormCurrency): string | null {
  const typed = typedCurrency(price);
  const shown = now.currency.trim().toUpperCase();
  if (!typed || !shown) return null;
  if (typed !== shown) return `The price says ${typed}, but this stays ${shown} unless you change it.`;
  return now.chosen ? null : `${typed}, from the price you typed.`;
}
