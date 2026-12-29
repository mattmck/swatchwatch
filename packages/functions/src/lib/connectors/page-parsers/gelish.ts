import { htmlToPlainText } from "../../product-text.js";
import { titleCaseShoutedWords } from "../store-filters/china-glaze.js";
import { cleanText } from "./shared.js";
import type { PageShade } from "./types.js";

/** One quoted value of the page's data, which is JavaScript rather than JSON (`void 0`, unquoted keys). */
const field = (product: string, key: string): string => {
  const match = new RegExp(`[{,]${key}:("(?:[^"\\\\]|\\\\.)*")`).exec(product);
  if (!match) return "";
  try {
    return cleanText(JSON.parse(match[1]));
  } catch {
    return "";
  }
};
const plain = (value: string) => cleanText(htmlToPlainText(value, 2000) ?? "");
const DESCRIPTION_REGEX = /,(?:short_)?description:\{html:"(?:[^"\\]|\\.)*"\}/g;
const PICTURE_REGEX = /\burl:"(https:\/\/cdn\.gelish\.com\/[^"]+)"/g;

/**
 * Morgan Taylor on gelish.com: the brand's color page carries all its products in one script. Only
 * products filed under "Nail Lacquer" are taken: the shop's own Gelish line is gel polish.
 */
export function parseGelishPage(html: string): PageShade[] {
  return html.split("{activity:").slice(1).flatMap((product): PageShade[] => {
    // The descriptions repeat a whole web page of other products.
    const [short] = /,short_description:\{html:("(?:[^"\\]|\\.)*")\}/.exec(product)?.slice(1) ?? [];
    const own = product.replace(DESCRIPTION_REGEX, "");
    const sku = field(own, "sku");
    const title = plain(field(own, "name"));
    const color = plain(field(own, "color_name"));
    if (!sku || !color || !/^Morgan Taylor\b/i.test(title) || !/\{name:"Nail Lacquer"/.test(own)) return [];
    const name = titleCaseShoutedWords(color);
    const price = /regular_price:\{value:(\d+(?:\.\d+)?),currency:"([A-Z]{3})"/.exec(own);
    const stock = field(own, "stock_status");
    // The first url_key belongs to a category; the product's own follows its related products.
    const urlKey = /\bupsell_products:\[[^\]]*\],url_key:"([^"]+)"/.exec(own)?.[1];
    // "…, 0.5 oz. LIGHT GREEN CRÈME": what the shop says of color and finish.
    const look = /\boz\.?\s*(.+)$/i.exec(title)?.[1];
    return [{
      id: sku,
      product: {
        "@type": "Product",
        name: `Nail Lacquer - ${name}`,
        sku,
        description: short ? plain(JSON.parse(short) as string) : "",
        image: pictures(own, sku),
        ...(price
          ? { offers: { price: Number(price[1]), priceCurrency: price[2], availability: stock === "IN_STOCK" ? "InStock" : "OutOfStock" } }
          : {}),
      },
      name,
      productLine: "Nail Lacquer",
      vendorCode: sku,
      url: urlKey ? `https://gelish.com/products/${urlKey}/${sku}` : null,
      descriptors: look ? [look] : [],
    }];
  });
}

/**
 * The product's pictures, its own bottle first (the shop mixes in those of the gel twin). The address
 * in the data answers 404: only sized copies exist, under the same address with the size added.
 */
function pictures(product: string, sku: string): string[] {
  const originals = [...new Set([...product.matchAll(PICTURE_REGEX)].map(([, picture]) => picture))];
  const own = originals.filter((picture) => picture.includes(sku));
  return [...own, ...originals.filter((picture) => !own.includes(picture))].map((picture) => `${picture}-840px@2x.webp`);
}
