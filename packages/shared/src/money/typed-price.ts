/** A price as people type it, for the forms of both apps (#1088). */

/** Largest price `NUMERIC(10,2)` holds (matches `MAX_PURCHASE_PRICE` in the API). */
export const MAX_PURCHASE_PRICE = 99_999_999.99;

export type PriceParse = { ok: true; value: number | null } | { ok: false; error: string };

const PRICE_FORMAT_ERROR = "Enter a price such as 12.50.";

/**
 * Parse a typed price without relying on the device locale: `12.50`, `12,50`, `$1,234.56`,
 * `1.234,56` and `1 234,56` all work. Empty = no price (`value: null`). With one kind of
 * separator, groups of exactly three digits after a leading 1–3 digit group are thousands
 * (`1,234` = 1234) and anything else is the decimal point (`12,5` = 12.5).
 */
export function parsePriceInput(text: string): PriceParse {
  const cleaned = text.replace(/[\s  '’]/g, "").replace(/\p{Sc}/gu, "");
  if (!cleaned) return { ok: true, value: null };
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
  if (fraction.length > 2) return { ok: false, error: "Use at most 2 decimal places." };
  const value = Number(`${integerPart || "0"}.${fraction || "0"}`);
  if (!Number.isFinite(value)) return { ok: false, error: PRICE_FORMAT_ERROR };
  if (value > MAX_PURCHASE_PRICE) return { ok: false, error: "That price is too large." };
  return { ok: true, value: Math.round(value * 100) / 100 };
}
