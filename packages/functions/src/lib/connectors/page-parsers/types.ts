import type { JsonLdProduct } from "../sitemap-jsonld.js";

/** One shade a page parser read off a product page. */
export interface PageShade {
  /** The shop's own number for the shade, unique across the shop: the record's external id. */
  id: string;
  /** schema.org-shaped fields the shared record builder reads (`name`, `sku`, `gtin`, `image`, `offers`, …). */
  product: JsonLdProduct;
  /** The shade's name on its own. */
  name: string;
  productLine: string | null;
  /** The number printed next to the name ("020"), stored as an alias so copies are told apart. */
  vendorCode: string | null;
  /** The shade's own address on the shop; the crawled page when null. */
  url: string | null;
  /** The color the shop itself publishes, `#RRGGBB`. */
  hex?: string | null;
  /** Finish and color words the shop files the shade under; finishes are read from them. */
  descriptors?: string[];
}

/** Reads every shade on a product page; an empty list when the page sells none. */
export type PageParser = (html: string, url: string) => PageShade[];
