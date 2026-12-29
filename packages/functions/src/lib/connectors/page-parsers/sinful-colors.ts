import { htmlToPlainText } from "../../product-text.js";
import { titleCaseShoutedWords } from "../store-filters/china-glaze.js";
import { cleanText } from "./shared.js";
import type { PageShade } from "./types.js";

const DETAIL_REGEX = /<div class="product-detail">([\s\S]*?)<\/main>/i;
const NAME_REGEX = /<h1[^>]*>([\s\S]*?)<\/h1>/i;
const SKU_REGEX = /\bSKU:\s*(\d{12,13})\b/i;
const IMAGE_REGEX = /<img\b[^>]*\bsrc="([^"?]+)/gi;
const TEXT_REGEX = /<\/h1>\s*<p>([\s\S]*?)<\/p>/i;

/** Sinful Colors (sinfulcolors.com): plain product pages, names in capitals, the SKU is the barcode. */
export function parseSinfulColorsPage(html: string, url: string): PageShade[] {
  const detail = DETAIL_REGEX.exec(html)?.[1] ?? "";
  const shouted = cleanText(htmlToPlainText(NAME_REGEX.exec(detail)?.[1] ?? "", 200));
  const sku = SKU_REGEX.exec(detail)?.[1];
  if (!shouted || !sku) return [];
  const name = titleCaseShoutedWords(shouted);
  return [{
    id: sku,
    product: {
      "@type": "Product",
      name,
      sku,
      gtin: sku,
      description: cleanText(htmlToPlainText(TEXT_REGEX.exec(detail)?.[1] ?? "", 2000)),
      image: [...detail.matchAll(IMAGE_REGEX)].map(([, source]) => new URL(source, url).toString()),
    },
    name,
    productLine: "Nail Polish",
    vendorCode: null,
    url: null,
  }];
}
