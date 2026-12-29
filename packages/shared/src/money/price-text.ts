/** A price in words (#1088). Amounts in different currencies are never converted or added together (D6). */

/**
 * `$12.50`; `12.50 XYZ` for a code that is no ISO currency, and plain `12.50` for a price saved without one.
 * Null when there is no price. `locale` is left out for the device's own.
 */
export function formatPrice(price: number | null | undefined, currency: string | null | undefined, locale?: string): string | null {
  if (price === null || price === undefined || !Number.isFinite(price)) return null;
  if (currency && /^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(locale, { style: "currency", currency }).format(price);
    } catch {
      // Unknown ISO code: fall through to the plain format.
    }
  }
  return `${price.toFixed(2)}${currency ? ` ${currency}` : ""}`;
}
