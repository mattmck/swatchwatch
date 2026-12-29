import { cleanText, jsonLdNodes } from "./shared.js";
import type { PageShade } from "./types.js";

const LINES: Readonly<Record<string, string>> = { enamel: "Enamel", "quick-dry": "Expressie Quick Dry", longwear: "Gel Couture Longwear" };

/**
 * Essie (essie.com): one JSON-LD `Product` per page, whose `sku` is the barcode. The address names
 * the line and color family: `/nail-polish/enamel/pinks/eternal-optimist`; shorter ones are lists.
 */
export function parseEssiePage(html: string, url: string): PageShade[] {
  const [, line, , shade] = new URL(url).pathname.split("/").filter(Boolean);
  const [product] = jsonLdNodes(html, "Product");
  const name = cleanText(product?.name);
  const sku = cleanText(product?.sku);
  if (!shade || !LINES[line] || !name || !sku) return [];
  return [{
    id: sku,
    product: { ...product, gtin: sku, image: fullSize(product.image) },
    name,
    productLine: LINES[line],
    vendorCode: null,
    url: null,
  }];
}

/** The pictures without the shop's 300-pixel limit (`h=300`, whose `hash` signs that size). */
function fullSize(image: unknown): string[] {
  return (Array.isArray(image) ? image : [image]).filter((entry): entry is string => typeof entry === "string").map((entry) => {
    const address = new URL(entry);
    address.searchParams.delete("h");
    address.searchParams.delete("hash");
    return address.toString();
  });
}
