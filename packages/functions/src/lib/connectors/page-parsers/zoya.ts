import { htmlToPlainText } from "../../product-text.js";
import { cleanText } from "./shared.js";
import type { PageShade } from "./types.js";

/** The page's own item number and name: `` var itemID = `ZP587`; var itemName = `Bevin`; ``. */
const ITEM_ID_REGEX = /\bvar\s+itemID\s*=\s*`([^`]+)`/;
const ITEM_NAME_REGEX = /\bvar\s+itemName\s*=\s*`([^`]+)`/;
const TITLE_REGEX = /<meta\s+property="og:title"\s+content="([^"]*)"/i;
const IMAGE_REGEX = /<img\b[^>]*\bid="hero_image"[^>]*\bsrc="([^"]+)"/i;
const PRICE_REGEX = /\bid="cprice2"[^>]*>\s*\$(\d+(?:\.\d{2})?)/i;
const DESCRIPTION_REGEX = /\bid="description-1"[^>]*>([\s\S]*?)<\/div>/i;
/** Only a nail color has the block with its color family and finish. */
const COLOR_FAMILY_REGEX = /\bid="ciFam"[^>]*>([^<]+)</i;
const FINISH_REGEX = /\bid="ciFin"[^>]*>([^<]+)</i;
/** "ZP1186R" is the petite bottle of ZP1186, the same shade. */
const PETITE_REGEX = /\bpetite\b|\bmini\b/i;
const SET_REGEX = /\b(?:quad|duo|trio|set|kit|sampler|collection|\d+\s*(?:pc|pieces?|pack))\b/i;

/**
 * Zoya (zoya.artofbeauty.com): one page per item without structured data. A page is a shade when it
 * has the color block; petite bottles and sets are left out, because the full bottle has its own page.
 */
export function parseZoyaPage(html: string, url: string): PageShade[] {
  const id = cleanText(ITEM_ID_REGEX.exec(html)?.[1]);
  const name = plain(ITEM_NAME_REGEX.exec(html)?.[1]);
  const family = plain(COLOR_FAMILY_REGEX.exec(html)?.[1]);
  const title = plain(TITLE_REGEX.exec(html)?.[1]);
  if (!/^ZP\d+$/.test(id) || !name || !family || PETITE_REGEX.test(`${name} ${title}`) || SET_REGEX.test(`${name} ${title}`)) {
    return [];
  }
  const image = IMAGE_REGEX.exec(html)?.[1];
  const price = PRICE_REGEX.exec(html)?.[1];
  const finish = plain(FINISH_REGEX.exec(html)?.[1]);
  return [{
    id,
    product: {
      "@type": "Product",
      name: `Zoya Nail Polish - ${name}`,
      sku: id,
      description: plain(DESCRIPTION_REGEX.exec(html)?.[1]),
      ...(image ? { image: new URL(image, url).toString() } : {}),
      ...(price ? { offers: { price, priceCurrency: "USD" } } : {}),
    },
    name,
    productLine: "Nail Polish",
    vendorCode: id,
    url: null,
    descriptors: [finish, family].filter(Boolean),
  }];
}

function plain(value: string | undefined): string {
  return cleanText(value ? htmlToPlainText(value, 2000) ?? "" : "");
}
