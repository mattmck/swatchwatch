import { cleanText, isRecord, jsonLdNodes } from "./shared.js";
import type { PageShade } from "./types.js";

/** "Pure Pearl (020)": the shade's name and the number printed on the bottle. */
const COLOR_REGEX = /^(.+?)\s*\((\d{3})\)$/;

/**
 * Revlon (revlon.com): a nail colour is one page, and its JSON-LD `ProductGroup` lists every shade as
 * a variant with its barcode, price and picture.
 */
export function parseRevlonPage(html: string): PageShade[] {
  return jsonLdNodes(html, "ProductGroup").flatMap((group) => {
    const productLine = cleanText(group.name).replace(/^Revlon\s+/i, "").replace(/[™®]/g, "") || null;
    const variants = Array.isArray(group.hasVariant) ? group.hasVariant.filter(isRecord) : [];
    return variants.flatMap((variant): PageShade[] => {
      const color = cleanText(variant.color);
      const id = cleanText(variant.sku);
      const [, name, code] = COLOR_REGEX.exec(color) ?? [null, color, null];
      if (!id || !name) return [];
      return [{
        id,
        product: { description: group.description, ...variant },
        name,
        productLine,
        vendorCode: code,
        url: cleanText(variant.url) || null,
      }];
    });
  });
}
