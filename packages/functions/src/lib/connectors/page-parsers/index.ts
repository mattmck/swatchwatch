import { parseRevlonPage } from "./revlon.js";
import { parseSallyHansenPage } from "./sally-hansen.js";
import { parseZoyaPage } from "./zoya.js";
import { parseEssiePage } from "./essie.js";
import { parseGelishPage } from "./gelish.js";
import { parseSinfulColorsPage } from "./sinful-colors.js";
import type { PageParser } from "./types.js";

export type { PageParser, PageShade } from "./types.js";

/**
 * Shops whose product pages the sitemap connector cannot read by the first JSON-LD `Product` alone:
 * pages that list many shades, or that carry their data in another form. Keyed by `data_source.name`.
 */
const PAGE_PARSERS: Readonly<Record<string, PageParser>> = {
  RevlonSitemap: parseRevlonPage,
  SallyHansenSitemap: parseSallyHansenPage,
  ZoyaSitemap: parseZoyaPage,
  EssieSitemap: parseEssiePage,
  MorganTaylorSitemap: parseGelishPage,
  SinfulColorsSitemap: parseSinfulColorsPage,
};

export function pageParserFor(source: string): PageParser | null {
  return Object.prototype.hasOwnProperty.call(PAGE_PARSERS, source) ? PAGE_PARSERS[source] : null;
}
