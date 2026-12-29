import { cleanText, isRecord } from "./shared.js";
import type { PageShade } from "./types.js";

/** A piece of the page's data as Next.js streams it: `self.__next_f.push([1,"…"])`. */
const DATA_CHUNK_REGEX = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
/** Where a shade starts in that data: its title, then its barcode, then its color. */
const SHADE_REGEX = /\{"system":\{[^{}]*\},"title":"(?:[^"\\]|\\.)*","sku":"\d{8,14}","colou?r":/g;

/** Gel that needs a lamp, press-on nails and kits have pages next to the polishes. */
const NOT_LACQUER_REGEX = /salon-gel-polish|press-ons|starter-kit/i;

/**
 * Sally Hansen (sallyhansen.com): one page per line, with every shade in the data the page streams to
 * the browser: name, barcode, the shop's own color, finish and pictures.
 */
export function parseSallyHansenPage(html: string, url: string): PageShade[] {
  if (NOT_LACQUER_REGEX.test(url)) return [];
  const data = [...html.matchAll(DATA_CHUNK_REGEX)].map(([, chunk]) => JSON.parse(chunk) as string).join("");
  const shades = new Map<string, PageShade>();
  for (const { index } of data.matchAll(SHADE_REGEX)) {
    const shade = readObject(data, index);
    const name = cleanText(shade?.name);
    const sku = cleanText(shade?.sku);
    if (!shade || !name || !sku || shades.has(sku)) continue;
    const title = cleanText(shade.title);
    const line = cleanText(title.split(/\s+[-–]\s+/)[0]).replace(/[™®]/g, "");
    const hex = /^#?([0-9a-f]{6})$/i.exec(cleanText(shade.colour ?? shade.color))?.[1];
    shades.set(sku, {
      id: sku,
      product: { "@type": "Product", name: title || name, sku, gtin: sku, description: cleanText(shade.description), image: images(shade) },
      name,
      productLine: line || null,
      vendorCode: null,
      url: cleanText(shade.slug) ? `${url}?shade=${encodeURIComponent(cleanText(shade.slug))}` : null,
      hex: hex ? `#${hex.toUpperCase()}` : null,
      descriptors: nodes(shade.filtersConnection)
        .filter((filter) => /Texture\/Finish/i.test(cleanText(filter.title)))
        .map((filter) => cleanText(filter.heading)),
    });
  }
  return [...shades.values()];
}

/** The JSON object that starts at `start`, or null when the data is cut off or not plain JSON. */
function readObject(data: string, start: number): Record<string, unknown> | null {
  let depth = 0;
  let inString = false;
  for (let i = start; i < data.length; i += 1) {
    const char = data[i];
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}" && (depth -= 1) === 0) {
      try {
        const value: unknown = JSON.parse(data.slice(start, i + 1));
        return isRecord(value) ? value : null;
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The `node` of each edge of a content list. */
function nodes(connection: unknown): Record<string, unknown>[] {
  const edges = isRecord(connection) && Array.isArray(connection.edges) ? connection.edges : [];
  return edges.filter(isRecord).map((edge) => edge.node).filter(isRecord);
}

/** The bottle pictures first, then the texture close-up. */
function images(shade: Record<string, unknown>): string[] {
  return [...nodes(shade.imagesConnection), ...nodes(shade.textureConnection)]
    .map((node) => cleanText(node.src))
    .filter(Boolean);
}
