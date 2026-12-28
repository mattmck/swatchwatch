/**
 * Generic Shopify Connector
 * 
 * Fetches products from any Shopify store's products.json endpoint.
 * Extracts hex colors from variant options, tags, and uses AI fallback
 * for color name → hex mapping when no hex is available.
 */

import type { SupportedConnectorSource } from "./types.js";
import { normalizeShopifyImages, type ShopifyProductImage } from "./shopify-images.js";
import { detectShopifyStoreClosed, isStoreClosedError, releaseResponseBody, StoreClosedError } from "./store-closed.js";
import {
  ConnectorPullOptions,
  ConnectorPullResult,
  ConnectorProductRecord,
  loadCatalogWithCache,
  ProductConnector,
  type StoredNameColor,
} from "./types.js";
import { detectHexFromColorName, stripHtmlToText } from "./color-name-detection.js";
import { shopifyProductText } from "../product-text.js";
import { fetchStoreFeed, readTextCapped, SOURCE_FEED_MAX_BYTES } from "../source-fetch.js";
import { classifyIngestedProduct, classifyProductCategory, MAX_PRODUCT_TITLE_LENGTH, namesNoShade } from "../product-category.js";
import type { ProductCategory } from "swatchwatch-shared";
import type { SourceKind, SourceSettings } from "../source-settings.js";
import { parseRetailerTitle, type RetailerTitle } from "./retailer-title.js";
import { shopifyStoreProductVerdict } from "./store-filters/index.js";
import {
  parseEditionCap,
  shopifyStoreProductLine,
  shopifyStoreShadeName,
  stripRetailerExclusiveSuffix,
  SHOPIFY_TITLE_PARSER_SOURCES,
  storeOtherSize,
} from "./shopify-title.js";
import {
  normalizeCurrencyCode,
  pickShopifyVariantPrice,
  resolveShopifyStoreCurrency,
  shopifyProductPrice,
  type StoreCurrency,
} from "../product-price.js";

const REQUEST_TIMEOUT_MS = parseIntEnv(
  process.env.SHOPIFY_CONNECTOR_REQUEST_TIMEOUT_MS,
  45000,
  5000,
  180000
);
const MAX_REQUEST_RETRIES = parseIntEnv(
  process.env.SHOPIFY_CONNECTOR_MAX_RETRIES,
  2,
  0,
  6
);
const RETRY_BASE_DELAY_MS = parseIntEnv(
  process.env.SHOPIFY_CONNECTOR_RETRY_BASE_DELAY_MS,
  1000,
  100,
  30000
);
export const USER_AGENT = "SwatchWatch/connector-ingestion (+https://github.com/mattmck/swatchwatch)";
const SHOPIFY_PAGE_LIMIT = 250;
/** Pages of `SHOPIFY_PAGE_LIMIT` products read per run: `SHOPIFY_CONNECTOR_MAX_PAGES`, overridden per source by `metadata.maxPages`. */
const DEFAULT_MAX_SHOPIFY_PAGES = parseIntEnv(process.env.SHOPIFY_CONNECTOR_MAX_PAGES, 30, 1, 200);
const DEFAULT_RECENT_DAYS = 120;

// Regex to extract hex color from option values like "#FF6B6B". The literal "#"
// and trailing word boundary are required so shade names made of hex letters
// ("Facade", "Decadence", "Chewiebacca") are not mistaken for colors.
const HEX_COLOR_REGEX = /#([0-9A-Fa-f]{6})\b/;

// Shopify product interface (generic)
interface ShopifyVariant {
  id?: number | string;
  title?: string | null;
  sku?: string | null;
  barcode?: string | null;
  price?: string | number | null;
  compare_at_price?: string | number | null;
  available?: boolean;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
}

export interface ShopifyProduct {
  id?: number | string;
  title?: string | null;
  handle?: string | null;
  vendor?: string | null;
  product_type?: string | null;
  tags?: string | string[] | null;
  variants?: ShopifyVariant[] | null;
  images?: Array<ShopifyProductImage | string> | null;
  created_at?: string | null;
  updated_at?: string | null;
  published_at?: string | null;
  [key: string]: unknown;
}

function parseIntEnv(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(value || "", 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, parsed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function summarizeResponseBody(bodyText: string): string {
  const normalized = bodyText.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return "";
  }
  return normalized.length > 220 ? `${normalized.slice(0, 220)}…` : normalized;
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function isRetryableRequestError(error: Error): boolean {
  if (error.name === "AbortError") {
    return true;
  }

  const message = error.message.toLowerCase();
  return (
    message.includes("timed out") ||
    message.includes("fetch failed") ||
    message.includes("econnreset") ||
    message.includes("econnrefused") ||
    message.includes("etimedout") ||
    message.includes("enotfound") ||
    message.includes("eai_again")
  );
}

function asShopifyProducts(value: unknown): ShopifyProduct[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  return value
    .filter((entry) => entry && typeof entry === "object")
    .map((entry) => entry as ShopifyProduct);
}

function extractProductsArray(payload: unknown): ShopifyProduct[] | null {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  const root = payload as Record<string, unknown>;
  const direct = asShopifyProducts(root.products);
  if (direct) {
    return direct;
  }

  const nestedCandidates: unknown[] = [];
  if (root.data && typeof root.data === "object") {
    nestedCandidates.push((root.data as Record<string, unknown>).products);
  }
  if (root.result && typeof root.result === "object") {
    nestedCandidates.push((root.result as Record<string, unknown>).products);
  }
  if (root.products && typeof root.products === "object") {
    const productsObj = root.products as Record<string, unknown>;
    nestedCandidates.push(productsObj.nodes, productsObj.items);
  }

  for (const candidate of nestedCandidates) {
    const extracted = asShopifyProducts(candidate);
    if (extracted) {
      return extracted;
    }
  }

  return null;
}

function describePayloadShape(payload: unknown): string {
  if (!payload || typeof payload !== "object") {
    return `payload type=${typeof payload}`;
  }

  const root = payload as Record<string, unknown>;
  const keys = Object.keys(root);
  const keySummary = keys.length > 0 ? keys.slice(0, 8).join(", ") : "(no keys)";
  const errors =
    typeof root.errors === "string"
      ? root.errors
      : typeof root.error === "string"
      ? root.error
      : null;
  const message =
    typeof root.message === "string"
      ? root.message
      : typeof root.description === "string"
      ? root.description
      : null;

  const details = [errors, message].filter((value): value is string => Boolean(value)).join(" | ");
  return details ? `keys=[${keySummary}] details="${details}"` : `keys=[${keySummary}]`;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const normalized = value.replace(/\s+/g, " ").trim();
    return normalized.length > 0 ? normalized : null;
  }
  if (typeof value === "number" || typeof value === "bigint") {
    return String(value);
  }
  return null;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => asNonEmptyString(entry))
    .filter((entry): entry is string => Boolean(entry));
}

function normalizeTags(tags: unknown): string[] {
  if (typeof tags === "string") {
    return tags
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return asStringArray(tags);
}

function normalizeVariants(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) {
    return [];
  }

  const normalized: Array<Record<string, unknown>> = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      continue;
    }

    const variant = entry as ShopifyVariant;
    normalized.push({
      id: asNonEmptyString(variant.id),
      title: asNonEmptyString(variant.title),
      sku: asNonEmptyString(variant.sku),
      barcode: asNonEmptyString(variant.barcode),
      price: asNonEmptyString(variant.price),
      compareAtPrice: asNonEmptyString(variant.compare_at_price),
      available: typeof variant.available === "boolean" ? variant.available : null,
      option1: asNonEmptyString(variant.option1),
      option2: asNonEmptyString(variant.option2),
      option3: asNonEmptyString(variant.option3),
    });
  }
  return normalized;
}

/**
 * Extract hex color from a Shopify variant option value
 * Looks for patterns like "#FF6B6B"; bare six-letter words are ignored.
 */
export function extractHexFromOption(optionValue: string | null): string | null {
  if (!optionValue) {
    return null;
  }

  const match = optionValue.match(HEX_COLOR_REGEX);
  if (match) {
    const hex = match[1].toUpperCase();
    return `#${hex}`;
  }

  return null;
}

/**
 * Extract color hex from variant options (option1, option2, option3)
 * and also from the product title
 */
export function extractHexFromProduct(product: ShopifyProduct): string | null {
  // Check variant options first
  if (product.variants && Array.isArray(product.variants)) {
    for (const variant of product.variants) {
      const variantHex =
        extractHexFromOption(variant.option1 ?? null) ||
        extractHexFromOption(variant.option2 ?? null) ||
        extractHexFromOption(variant.option3 ?? null);
      if (variantHex) {
        return variantHex;
      }
    }
  }

  // Fallback: check product title
  const titleHex = extractHexFromOption(product.title || null);
  if (titleHex) {
    return titleHex;
  }

  return null;
}

const FINISH_TAG_PREFIXES = ["finish:", "type:", "collection:"];

/**
 * Prefixes for the stores whose shades were first ingested with others: the first finish is part of
 * a shade's stored identity (`shade.finish`), so a changed one would no longer find its shade.
 */
const SOURCE_FINISH_TAG_PREFIXES: Readonly<Record<string, string[]>> = {
  HoloTacoShopify: ["finish:"],
};

/**
 * Extract raw finish/type values from tags (common patterns: finish:, type:, collection:).
 *
 * Legacy: the first value becomes the shade identity key (shade.finish), so this is kept
 * unchanged for dedup stability. Canonical multi-finish values (shade.finishes) are derived
 * from `tags` at materialization time via parseFinishesFromTags (lib/finishes.ts).
 */
function extractFinishFromTags(tags: string[], source: string): string[] {
  const finishes: string[] = [];
  const prefixes = SOURCE_FINISH_TAG_PREFIXES[source] ?? FINISH_TAG_PREFIXES;

  for (const tag of tags) {
    const lowerTag = tag.toLowerCase();
    for (const prefix of prefixes) {
      if (lowerTag.startsWith(prefix)) {
        const value = tag.slice(prefix.length).trim();
        if (value) {
          finishes.push(value);
        }
      }
    }
  }

  return finishes;
}

/**
 * Extract color from tags (pattern: color:)
 */
function extractColorFromTags(tags: string[]): string[] {
  const colors: string[] = [];
  const prefix = "color:";

  for (const tag of tags) {
    const lowerTag = tag.toLowerCase();
    if (lowerTag.startsWith(prefix)) {
      const value = tag.slice(prefix.length).trim();
      if (value) {
        colors.push(value);
      }
    }
  }

  return colors;
}

function extractTaggedValues(tags: string[], prefix: string): string[] {
  const lowerPrefix = prefix.toLowerCase();
  return tags
    .filter((tag) => tag.toLowerCase().startsWith(lowerPrefix))
    .map((tag) => tag.slice(prefix.length).trim())
    .filter(Boolean);
}

/**
 * Whether a Shopify product is ingested: the shared connector gate (`classifyIngestedProduct` in
 * lib/product-category.ts, #347/#349). Accessories (tools, stamping plates, charms, magnets, ... in
 * the title or product type, explicit tool type tags, or the June tag blocklist) are rejected;
 * color polishes need a polish signal (`nail polish`, `polish`, `lacquer`, `varnish`, `enamel` and
 * plurals) in the product type or tags; toppers, top/base coats and treatments are accepted with
 * their category even without one (D-E). Matching is case-insensitive, `_`/`-` count as spaces,
 * and words match whole (`polished` is not a polish signal).
 */
export function isNailPolish(productType: string | null, tags: string[], title?: string | null): boolean {
  return classifyIngestedProduct({ title, productType, tags }).accept;
}

/**
 * Exact (normalized) tags that mark a Shopify product as a multi-shade set or
 * bundle rather than a single shade. Matching is exact on the whole tag, so
 * collection tags that merely name a set (e.g. Mooncat's per-shade
 * `collection:lost-in-a-folktale-set`) do not mark the shade as a bundle.
 */
const BUNDLE_TAGS = new Set([
  "bundle",
  "bundle:product",
  "product-bundle",
  // Mooncat tags its boxed collection sets this way (no bundle:* tag on some).
  "collection-set",
  "gift-set",
]);

/** Tags that say nothing about the product. Moon Shine Mani: its single shades that a bundle offers. */
const IGNORED_STORE_TAGS: Readonly<Record<string, readonly string[]>> = {
  MoonShineManiShopify: ["bundles"],
};

/** The product's tags without the ones that mislead on this store. */
function storeTags(source: string, tags: unknown): string[] {
  const ignored = Object.hasOwn(IGNORED_STORE_TAGS, source) ? IGNORED_STORE_TAGS[source] : [];
  return normalizeTags(tags).filter((tag) => !ignored.includes(tag.trim().toLowerCase()));
}

/**
 * True when the product's tags mark it as a set/bundle. Tags are lowercased,
 * trimmed, and `_`/whitespace runs are folded to `-`, so `Collection Set` and
 * `collection_set` match `collection-set`.
 */
export function isBundle(tags: string[]): boolean {
  return tags.some((tag) =>
    BUNDLE_TAGS.has(tag.trim().toLowerCase().replace(/[\s_]+/g, "-"))
  );
}

function shouldApplyTextFilter(searchTerm: string): boolean {
  const normalized = searchTerm.trim().toLowerCase();
  return ![
    "",
    "nail polish",
    "nail_polish",
    "nailpolish",
    "all",
    "*",
    "recent",
    "latest",
    "new",
  ].includes(normalized);
}

function resolveRecentDays(
  searchTerm: string,
  recentDays?: number
): number | undefined {
  if (
    typeof recentDays === "number" &&
    Number.isFinite(recentDays) &&
    recentDays > 0
  ) {
    return recentDays;
  }

  const normalized = searchTerm.trim().toLowerCase();
  if (["recent", "latest", "new"].includes(normalized)) {
    return DEFAULT_RECENT_DAYS;
  }

  return undefined;
}

function toTimestamp(value: unknown): number {
  const text = asNonEmptyString(value);
  if (!text) {
    return 0;
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function productTimestamp(product: ShopifyProduct): number {
  return Math.max(
    toTimestamp(product.published_at),
    toTimestamp(product.created_at),
    toTimestamp(product.updated_at)
  );
}

/** Linear-time trailing-slash trim (a `/\/+$/` regex backtracks quadratically on long runs). */
function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(0, end);
}

export class ShopifyGenericConnector implements ProductConnector {
  readonly source: SupportedConnectorSource;

  private readonly baseUrl: string;
  private readonly brandName: string;
  private readonly configuredCurrency: string | null;
  /** The source's `data_source.metadata` settings (`readSourceSettings`), when the worker passed them. */
  private readonly settings: SourceSettings | undefined;
  private storeCurrency: Promise<StoreCurrency> | null = null;

  constructor(
    source: SupportedConnectorSource,
    baseUrl?: string | null,
    options: { currency?: string | null; settings?: SourceSettings } = {}
  ) {
    this.source = source;
    this.configuredCurrency = options.currency ?? null;
    this.settings = options.settings;
    this.brandName = shopifyBrandName(source);
    this.baseUrl = stripTrailingSlashes(baseUrl || this.defaultBaseUrl());
  }

  private defaultBaseUrl(): string {
    return defaultShopifyBaseUrl(this.source);
  }

  /**
   * The store currency for this run's prices: the source's `data_source.metadata.currency`,
   * else the shop's `/meta.json` (asked once, only when some product has a variant price).
   */
  private async resolveStoreCurrency(products: readonly ShopifyProduct[]): Promise<StoreCurrency> {
    if (!this.storeCurrency) {
      const configured = normalizeCurrencyCode(this.configuredCurrency);
      const needsCurrency = products.some((product) => pickShopifyVariantPrice(product.variants) !== null);
      this.storeCurrency =
        configured || !needsCurrency
          ? Promise.resolve<StoreCurrency>(
              configured ? { currency: configured, source: "source_metadata" } : { currency: null, source: "unknown" }
            )
          : resolveShopifyStoreCurrency(null, this.baseUrl);
    }
    return this.storeCurrency;
  }

  async pullProducts(options: ConnectorPullOptions): Promise<ConnectorPullResult> {
    // Set only when this pull downloaded the catalog; a cached catalog (a continuation's
    // snapshot) carries no completeness flag, so it never reports one.
    let fetchedComplete = null as boolean | null;
    const allProducts = await loadCatalogWithCache<ShopifyProduct>(options.catalogCache, async () => {
      const fetched = await this.fetchAllProducts();
      fetchedComplete = fetched.complete;
      return fetched.products;
    });
    const storeCurrency = await this.resolveStoreCurrency(allProducts);
    // Gate, filter and sort on raw product fields (sync, no AI); only the page window is enriched.
    const gated: Array<{
      product: ShopifyProduct;
      category: ProductCategory;
      retailer: RetailerListing | undefined;
      timestamp: number;
    }> = [];
    let vendorlessSkipped = 0;
    for (const product of allProducts) {
      const gate = gateShopifyProduct(product, this.source, this.settings);
      if (gate.accept) {
        gated.push({ product, category: gate.category, retailer: gate.retailer, timestamp: productTimestamp(product) });
      } else if (gate.vendorless) {
        vendorlessSkipped += 1;
      }
    }

    const textFilter = shouldApplyTextFilter(options.searchTerm)
      ? options.searchTerm.trim().toLowerCase()
      : null;
    const recentDays = resolveRecentDays(options.searchTerm, options.recentDays);
    const cutoffEpoch = recentDays
      ? Date.now() - recentDays * 24 * 60 * 60 * 1000
      : null;

    let filtered = gated;
    if (textFilter) {
      filtered = filtered.filter(({ product, retailer }) => {
        const tags = retailer ? retailer.tags : storeTags(this.source, product.tags);
        const values = [
          asNonEmptyString(product.title),
          asNonEmptyString(product.vendor),
          // The brand the record will carry (a placeholder vendor resolves to the store's brand;
          // a retailer listing's vendor goes through the source's alias map).
          retailer ? retailer.brand : resolveBrandStoreVendor(product.vendor, this.settings?.vendorAliases, this.brandName),
          asNonEmptyString(product.handle),
          ...tags,
          // The record's derived collections and finishes, as the enriched record carries them.
          ...(retailer ? [] : extractTaggedValues(tags, "collection:")),
          ...(retailer ? [] : extractFinishFromTags(tags, this.source)),
        ].filter((entry): entry is string => Boolean(entry));
        return values.some((entry) => entry.toLowerCase().includes(textFilter));
      });
    }

    if (cutoffEpoch !== null) {
      filtered = filtered.filter((entry) => entry.timestamp >= cutoffEpoch);
    }

    // Array#sort is stable, so equal timestamps keep catalog order across repeated calls.
    filtered.sort((a, b) => b.timestamp - a.timestamp);

    const offset = Math.max(0, (options.page - 1) * options.pageSize);
    const windowed = filtered.slice(offset, offset + options.pageSize).slice(0, options.maxRecords);
    const storedNameColors =
      windowed.length > 0
        ? await options.loadStoredNameColors?.(windowed.map(({ product }) => asNonEmptyString(product.id) as string))
        : undefined;
    const records = await Promise.all(
      windowed.map(({ product, category, retailer }) =>
        enrichShopifyRecord(product, {
          baseUrl: this.baseUrl,
          brandName: this.brandName,
          ...(this.settings ? { vendorAliases: this.settings.vendorAliases } : {}),
          source: this.source,
          storeCurrency: storeCurrency.currency,
          category,
          ...(retailer ? { retailer } : {}),
          storedNameColor: storedNameColors?.get(asNonEmptyString(product.id) as string),
        })
      )
    );

    return {
      source: this.source as any,
      records,
      ...(fetchedComplete === null
        ? {}
        : {
            catalog: {
              externalIds: allProducts.map((product) => String(product.id)),
              complete: fetchedComplete && allProducts.length > 0,
            },
          }),
      metadata: {
        requestUrl: `${this.baseUrl}/products.json`,
        responsePage: options.page,
        responsePageSize: options.pageSize,
        sourceCount: filtered.length,
        sourcePageCount:
          options.pageSize > 0
            ? Math.ceil(filtered.length / options.pageSize)
            : null,
        fetchedProductCount: allProducts.length,
        recentDays: recentDays || null,
        textFilter: textFilter || null,
        connectorType: "generic-shopify",
        storeCurrency: storeCurrency.currency,
        storeCurrencySource: storeCurrency.source,
        // Retailer listings dropped because no brand could be read from the vendor.
        ...(usesRetailerListingTitles(this.source, this.settings) ? { vendorlessSkipped } : {}),
      },
    };
  }

  /** `complete` is true only when the loop ended on a page shorter than the page limit. */
  private async fetchAllProducts(): Promise<{ products: ShopifyProduct[]; complete: boolean }> {
    const allProducts: ShopifyProduct[] = [];
    let complete = false;

    const maxPages = this.settings?.maxPages ?? DEFAULT_MAX_SHOPIFY_PAGES;

    for (let page = 1; page <= maxPages; page += 1) {
      if (page > 1) {
        // Politeness: at least SHOPIFY_CONNECTOR_PAGE_DELAY_MS between requests to the store (read per run).
        const delayMs = parseIntEnv(process.env.SHOPIFY_CONNECTOR_PAGE_DELAY_MS, 1000, 0, 10000);
        if (delayMs > 0) await sleep(delayMs);
      }
      const params = new URLSearchParams({
        limit: String(SHOPIFY_PAGE_LIMIT),
        page: String(page),
      });
      const endpoint = `${this.baseUrl}/products.json?${params.toString()}`;
      const payload = await this.fetchJson(endpoint);

      const pageProducts = extractProductsArray(payload);
      if (!pageProducts) {
        throw new Error(
          `${this.source} response missing products array (${describePayloadShape(payload)})`
        );
      }

      allProducts.push(...pageProducts);

      if (pageProducts.length === 0 || pageProducts.length < SHOPIFY_PAGE_LIMIT) {
        complete = true;
        break;
      }
    }

    return { products: allProducts, complete };
  }

  private async fetchJson(url: string): Promise<unknown> {
    const attemptCount = MAX_REQUEST_RETRIES + 1;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= attemptCount; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const response = await fetchStoreFeed(url, {
          method: "GET",
          headers: {
            Accept: "application/json",
            "User-Agent": USER_AGENT,
          },
          signal: controller.signal,
        });

        // A password-locked storefront is closed, not broken: stop here (no retry, no bypass).
        const closedReason = detectShopifyStoreClosed(response);
        if (closedReason) {
          // The body is never read: release the connection before stopping.
          await releaseResponseBody(response);
          throw new StoreClosedError({
            source: this.source,
            reason: closedReason,
            httpStatus: response.status,
            url,
          });
        }

        const bodyText = await readTextCapped(response, SOURCE_FEED_MAX_BYTES);
        if (!response.ok) {
          const bodyPreview = summarizeResponseBody(bodyText);
          const statusMessage = `${this.source} request failed: ${response.status} ${response.statusText}`;
          const errorMessage = bodyPreview ? `${statusMessage} :: ${bodyPreview}` : statusMessage;
          const statusError = new Error(errorMessage);

          if (attempt < attemptCount && isRetryableStatus(response.status)) {
            const backoffMs = RETRY_BASE_DELAY_MS * attempt;
            console.warn(
              `${this.source} request retry ${attempt}/${MAX_REQUEST_RETRIES} after HTTP ${response.status}; waiting ${backoffMs}ms`,
              { url }
            );
            await sleep(backoffMs);
            continue;
          }

          throw statusError;
        }

        try {
          return bodyText ? JSON.parse(bodyText) : {};
        } catch (parseError) {
          const parseMessage = parseError instanceof Error ? parseError.message : String(parseError);
          const bodyPreview = summarizeResponseBody(bodyText);
          const jsonError = new Error(
            `${this.source} returned invalid JSON: ${parseMessage}${bodyPreview ? ` :: ${bodyPreview}` : ""}`
          );

          if (attempt < attemptCount) {
            const backoffMs = RETRY_BASE_DELAY_MS * attempt;
            console.warn(
              `${this.source} invalid JSON retry ${attempt}/${MAX_REQUEST_RETRIES}; waiting ${backoffMs}ms`,
              { url }
            );
            await sleep(backoffMs);
            continue;
          }

          throw jsonError;
        }
      } catch (error) {
        if (isStoreClosedError(error)) throw error;
        let normalizedError = error instanceof Error ? error : new Error(String(error));
        if (normalizedError.name === "AbortError") {
          normalizedError = new Error(
            `${this.source} request timed out after ${REQUEST_TIMEOUT_MS}ms`
          );
        }

        if (attempt < attemptCount && isRetryableRequestError(normalizedError)) {
          const backoffMs = RETRY_BASE_DELAY_MS * attempt;
          console.warn(
            `${this.source} request retry ${attempt}/${MAX_REQUEST_RETRIES} after error: ${normalizedError.message}; waiting ${backoffMs}ms`,
            { url }
          );
          await sleep(backoffMs);
          continue;
        }

        lastError = normalizedError;
        break;
      } finally {
        clearTimeout(timeout);
      }
    }

    throw lastError || new Error(`${this.source} request failed`);
  }
}

// Shared map used by connector runtime and data_source auto-provisioning.
export const SHOPIFY_SOURCE_BASE_URLS: Record<string, string> = {
  MooncatShopify: "https://www.mooncat.com",
  DamNailPolishShopify: "https://damnailpolish.com",
  ClionadhShopify: "https://clionadhcosmetics.com",
  OrlyShopify: "https://orlybeauty.com",
  BeesKneesLacquerShopify: "https://www.beeskneeslacquer.com",
  GreatLakesLacquerShopify: "https://www.greatlakeslacquer.com",
  RoylaleeShopify: "https://roylalee.com",
  GardenPathLacquersShopify: "https://gardenpathlacquers.com",
  KathleenAndCoShopify: "https://kathleenandco.com",
  PrismParadeShopify: "https://prismparade.com",
  SassysaucePolishShopify: "https://sassysaucepolish.com",
  ColorClubShopify: "https://colorclub.com",
  RogueLacquerShopify: "https://roguelacquer.com",
  SwampGlossShopify: "https://swampgloss.com",
  RedEyedLacquerShopify: "https://redeyedlacquer.com",
  CupcakePolishShopify: "https://www.cupcakepolish.com",
  LoudBabbsShopify: "https://loudbabbs.com",
  PaintItPrettyPolishShopify: "https://paintitprettypolish.com",
  ChinaGlazeShopify: "https://chinaglaze.com",
  LeMiniMacaronShopify: "https://www.leminimacaron.eu",
  CrackedPolishShopify: "https://crackedpolish.com",
  OliveAvePolishShopify: "https://oliveavepolish.com",
  LightsLacquerShopify: "https://lightslacquer.com",
  ZombieClawPolishShopify: "https://zombieclawpolish.com",
  PotionPolishShopify: "https://www.potionpolish.com",
  StarrilyShopify: "https://www.starrily.com",
  TylerStrinketsShopify: "https://tylerstrinkets.com",
  DrunkFairyPolishShopify: "https://drunkfairypolish.com",
  NightOwlLacquerShopify: "https://nightowllacquer.com",
  PahlishShopify: "https://pahlish.com",
  EmilyDeMollyShopify: "https://emilydemolly.com",
  CirqueColorsShopify: "https://cirquecolors.com",
  StellaChromaShopify: "https://stellachroma.com",
  LemmingLacquerShopify: "https://lemminglacquer.com",
  SweetAndSourLacquerShopify: "https://sweetandsourlacquer.com",
  PolishPickupShopify: "https://polishpickup.com",
  HarlowAndCoShopify: "https://www.harlowandco.org",
  BeyondPolishShopify: "https://www.beyondpolish.com",
  HypnoticPolishShopify: "https://www.hypnoticpolish.com",
  DeborahLippmannShopify: "https://deborahlippmann.com",
  LondontownShopify: "https://londontownusa.com",
  CoteShopify: "https://coteshop.co",
  ManucuristShopify: "https://manucurist.com",
  OliveAndJuneShopify: "https://oliveandjune.com",
  PiggyPaintShopify: "https://piggypaint.com",
  MavalaShopify: "https://mavala.com",
  WetNWildShopify: "https://wetnwildbeauty.com",
  AlchemyLacquersShopify: "https://alchemylacquers.com",
  PenelopeLuzShopify: "https://penelopeluz.com",
  NoodlesNailPolishShopify: "https://noodlesnailpolish.com",
  CndShopify: "https://cnd.com",
  BarryMShopify: "https://barrym.com",
  DazzleDryShopify: "https://dazzledry.com",
  SundaysShopify: "https://dearsundays.com",
  JinsoonShopify: "https://jinsoon.com",
  TenovertenShopify: "https://tenoverten.com",
  NailberryShopify: "https://nailberry.co.uk",
  DndShopify: "https://dndgel.com",
  GlamPolishShopify: "https://glampolish.com.au",
  NailHootShopify: "https://nailhoot.com",
  MoonShineManiShopify: "https://moonshinemani.com",
  FunLacquerShopify: "https://funlacquer.com",
  AnchorAndHeartShopify: "https://anchorandheartlacquer.com",
  ButterLondonShopify: "https://butterlondon.com",
  EllaMilaShopify: "https://ellamila.com",
  KiaraSkyShopify: "https://kiarasky.com",
  StaticNailsShopify: "https://staticnails.com",
  PacificaShopify: "https://pacificabeauty.com",
  RevlonShopify: "https://revlon.com",
  ModelonesShopify: "https://modelones.com",
  DreamlandLacquerShopify: "https://dreamlandlacquer.com",
  EtherealLacquerShopify: "https://ethereallacquer.com",
  PiColorsShopify: "https://picolors.com",
  LuridLacquerShopify: "https://luridlacquer.com",
  JenAndBerriesShopify: "https://jandberries.com",
  BcbLacquersShopify: "https://bcblacquers.com",
  ArcanaLacquerShopify: "https://arcanalacquer.com",
  LumenShopify: "https://lumennails.com",
  NailsIncShopify: "https://nailsinc.com",
  HoloTacoShopify: "https://www.holotaco.com",
};

/**
 * Shopify sources registered disabled until the owner approves them (roadmap
 * 2026-10-to-12 §6 decision 4). Migration 20261017062550000_add-indie-shopify-sources
 * seeds their data_source rows with enabled=false; this set makes auto-provisioning
 * (ensureSupportedShopifyDataSources) create them disabled too, in case the code
 * reaches an environment before that migration has run. Removing a name here does
 * not enable an existing row: set data_source.enabled = true for that.
 */
export const SHOPIFY_SOURCES_PENDING_APPROVAL: ReadonlySet<string> = new Set([
  // NightOwlLacquerShopify approved 2026-10-17 (docs/decisions-2026-10.md D2).
  // PahlishShopify, EmilyDeMollyShopify and CirqueColorsShopify: the owner reported the
  // stores' sign-off on 2026-10-19. StellaChromaShopify, LemmingLacquerShopify and
  // SweetAndSourLacquerShopify: written permission received by the owner by email on
  // 2026-10-22 (docs/indie-sources-2026-10.md). Add a new store here until its OK is
  // recorded in data_source.metadata.notes.
  // Retailer source, pending owner OK; see docs/superpowers/plans/2026-11-06-polish-pickup-retailer-listings.md.
  "PolishPickupShopify",
  // Retailer source, pending the store's written OK (Shopify default terms clause); brand sources plan, Task 8.
  "HypnoticPolishShopify",
  // Brand stores whose terms could not be read (Mavala: terms page answered 500; CND: no terms
  // page; Barry M: terms page 404), 2026-11-08; brand sources plan, Task 10.
  "MavalaShopify",
  "CndShopify",
  "BarryMShopify",
  // Brand stores whose terms carry an automated-access clause (eleven the stock Shopify one, nine their
  // own), 2026-11-08; pending the owner's email (spec section 7); brand sources plan, Task 12.
  "DazzleDryShopify",
  "SundaysShopify",
  "JinsoonShopify",
  "TenovertenShopify",
  "NailberryShopify",
  "DndShopify",
  "GlamPolishShopify",
  "NailHootShopify",
  "MoonShineManiShopify",
  "FunLacquerShopify",
  "AnchorAndHeartShopify",
  "ButterLondonShopify",
  "EllaMilaShopify",
  "KiaraSkyShopify",
  "StaticNailsShopify",
  "PacificaShopify",
  "RevlonShopify",
  "ModelonesShopify",
  "DreamlandLacquerShopify",
  "EtherealLacquerShopify",
  // Readable shops from the December 2026 survey: no clause found is not an OK (docs/source-survey-2026-12.md).
  "PiColorsShopify",
  "LuridLacquerShopify",
  "JenAndBerriesShopify",
  "BcbLacquersShopify",
  "ClionadhShopify",
  "ArcanaLacquerShopify",
  "LumenShopify",
  // Its terms forbid it; read by decision of the owner (#1073).
  "NailsIncShopify",
]);

/** Retailer sources (listings attach to brand shades as extra buy links; never override brand-store data). */
// Every data_source seeded with metadata.kind = "retailer" must be listed here, or
// auto-provisioning (createDataSourceIfMissing) creates it as a brand store on a database
// that has not run its migration (tests/shopify-indie-sources.unit.test.cjs checks the seed).
export const SHOPIFY_RETAILER_SOURCES: ReadonlySet<string> = new Set([
  "PolishPickupShopify",
  "HarlowAndCoShopify",
  "BeyondPolishShopify",
  "HypnoticPolishShopify",
]);

/** True when the Shopify source is a multi-brand retailer rather than a brand store. */
export function isShopifyRetailerSource(source: string): boolean {
  return SHOPIFY_RETAILER_SOURCES.has(source);
}

/** Whether a newly auto-provisioned data_source row for `source` starts enabled. */
export function isShopifySourceEnabledByDefault(source: string): boolean {
  return !SHOPIFY_SOURCES_PENDING_APPROVAL.has(source);
}

// Shopify stores that never set a vendor publish a placeholder (Night Owl Lacquer
// lists most of its catalog as "vendor-unknown"); a placeholder must not become a brand.
const PLACEHOLDER_VENDORS: ReadonlySet<string> = new Set([
  "vendor-unknown",
  "vendor unknown",
  "unknown vendor",
  "default vendor",
]);

/**
 * The product's vendor, or the source's brand when the vendor is missing or a placeholder.
 * A vendor shouted in capitals that spells the source's brand (Stella Chroma lists every
 * product as "STELLA CHROMA") takes the brand's casing; any other spelling is the store's.
 */
export function resolveShopifyVendor(vendor: unknown, brandName: string): string {
  const normalized = asNonEmptyString(vendor);
  if (!normalized || PLACEHOLDER_VENDORS.has(normalized.toLowerCase())) {
    return brandName;
  }
  if (
    normalized === normalized.toUpperCase() &&
    normalized !== normalized.toLowerCase() &&
    normalized.toLowerCase() === brandName.toLowerCase()
  ) {
    return brandName;
  }
  return normalized;
}

function collapseVendorKey(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The `vendorAliases` target for `vendor` (keys matched lower-cased and whitespace-collapsed), else null. */
function vendorAliasFor(vendor: string | null, aliases: Record<string, string> | undefined): string | null {
  if (!vendor || !aliases) {
    return null;
  }
  const key = collapseVendorKey(vendor);
  const alias = Object.entries(aliases).find(([aliasKey]) => collapseVendorKey(aliasKey) === key);
  return alias ? alias[1] : null;
}

/**
 * The brand of a product on a brand store: the source's `vendorAliases` entry for the vendor
 * first (wet n wild lists products as "Markwins WNW" and "wet n wild Beauty"), else exactly
 * `resolveShopifyVendor`, so a brand store without aliases is unchanged.
 */
export function resolveBrandStoreVendor(
  vendor: unknown,
  aliases: Record<string, string> | undefined,
  brandName: string
): string {
  return vendorAliasFor(asNonEmptyString(vendor), aliases) ?? resolveShopifyVendor(vendor, brandName);
}

/**
 * The brand a retailer (or feed) listing belongs to: the source's `vendorAliases` entry for the
 * vendor (matched lower-cased and whitespace-collapsed), else the vendor as `resolveShopifyVendor`
 * reads it. A brand source falls back to its own brand for a missing or placeholder vendor; a
 * retailer or feed gets null, because a multi-brand store's own name is never a polish brand.
 */
export function resolveRetailerVendor(
  vendor: unknown,
  aliases: Record<string, string>,
  fallbackBrand: string,
  kind: SourceKind = "brand"
): string | null {
  const normalized = asNonEmptyString(vendor);
  const alias = vendorAliasFor(normalized, aliases);
  if (alias) {
    return alias;
  }
  if (kind !== "brand" && (!normalized || PLACEHOLDER_VENDORS.has(normalized.toLowerCase()))) {
    return null;
  }
  return resolveShopifyVendor(vendor, fallbackBrand);
}

/**
 * The brand of a record from a non-Shopify connector (product feed, sitemap, WooCommerce, Big
 * Cartel), through the same helpers as a Shopify product: a brand source reads `itemBrand` with
 * `resolveBrandStoreVendor` (the `vendorAliases` entry first, then the item's brand unless it is
 * a placeholder, then `settings.brand`); a retailer or feed source with `resolveRetailerVendor` (alias, else the
 * item's brand unless missing or a placeholder), then `settings.brand`. Null when neither names a
 * brand (the connectors skip the record and count it as `vendorlessSkipped`).
 */
export function resolveConnectorBrand(itemBrand: unknown, settings: SourceSettings): string | null {
  if (settings.kind === "brand") {
    const item = asNonEmptyString(itemBrand);
    const alias = vendorAliasFor(item, settings.vendorAliases);
    if (alias) return alias;
    // A placeholder item brand ("Vendor Unknown") never becomes the brand, not even as the fallback.
    const usableItem = item && !PLACEHOLDER_VENDORS.has(item.toLowerCase()) ? item : null;
    const fallback = settings.brand ?? usableItem;
    return fallback ? resolveShopifyVendor(itemBrand, fallback) : null;
  }
  return (
    resolveRetailerVendor(itemBrand, settings.vendorAliases, settings.brand ?? "", settings.kind) ?? settings.brand ?? null
  );
}

/**
 * Whether `source` runs in retailer mode: its settings say it is not a brand store, and it has no
 * store title parser of its own (Polish Pickup's "Vendor | Shade" titles keep that parser).
 */
function usesRetailerListingTitles(source: string, settings: SourceSettings | undefined): settings is SourceSettings {
  return settings !== undefined && settings.kind !== "brand" && !SHOPIFY_TITLE_PARSER_SOURCES.includes(source);
}

/** Retailer tags without leading pipes and spaces (Hypnotic Polish tags finishes "| Shimmer", "|| Top Coat"). */
function stripRetailerTagPipes(tags: string[]): string[] {
  return tags.map((tag) => tag.replace(/^[|\s]+/, "")).filter(Boolean);
}

const RETAILER_DISCONTINUED_TAGS: ReadonlySet<string> = new Set(["discontinued", "bp-discontinued"]);

/** A retailer listing as `gateShopifyProduct` read it, handed to `enrichShopifyRecord` unchanged. */
export interface RetailerListing {
  kind: SourceKind;
  /** The listing's brand (`resolveRetailerVendor`). */
  brand: string;
  /** `parseRetailerTitle` of the listing title (never a set). */
  title: RetailerTitle;
  /** The product's tags with leading pipes stripped. */
  tags: string[];
}

export interface ShopifyGateResult {
  accept: boolean;
  category: ProductCategory;
  /** Set on an accepted product of a retailer-mode source. */
  retailer?: RetailerListing;
  /** A retailer-mode product dropped because its vendor names no brand. */
  vendorless?: true;
}

/** The brand name a source's name spells ("MooncatShopify" -> "Mooncat"). */
function shopifyBrandName(source: string): string {
  return source.replace(/Shopify$/, "").replace(/([A-Z])/g, " $1").trim();
}

/** The source's store URL from `SHOPIFY_SOURCE_BASE_URLS`, else `https://<name without Shopify>.com`. */
export function defaultShopifyBaseUrl(source: string): string {
  return (
    SHOPIFY_SOURCE_BASE_URLS[source] ||
    `https://${source.replace(/Shopify$/, "").toLowerCase().replace(/ /g, "")}.com`
  );
}

const MONTH_ABBREVIATION_REGEX = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)$/;

/**
 * The sync ingest decision for one Shopify product: the store filter (store-filters/, #328), the
 * shared connector gate and the bundle/set checks. In retailer mode (`settings.kind` is not
 * `brand`, and the source has no store title parser) the product also needs a brand from its
 * vendor (`resolveRetailerVendor`) and a single-shade listing title (`parseRetailerTitle`); the
 * accepted result carries that parse as `retailer`.
 */
export function gateShopifyProduct(
  product: ShopifyProduct,
  source: string,
  settings?: SourceSettings
): ShopifyGateResult {
  const reject = { accept: false, category: "accessory" as ProductCategory };
  const title = asNonEmptyString(product.title);
  if (!asNonEmptyString(product.id) || !title || title.length > MAX_PRODUCT_TITLE_LENGTH) {
    return reject;
  }

  const retailerMode = usesRetailerListingTitles(source, settings);
  const tags = retailerMode ? stripRetailerTagPipes(normalizeTags(product.tags)) : storeTags(source, product.tags);
  const productType = asNonEmptyString(product.product_type);

  // Skip accessories, non-nail products and bundles; keep coats/toppers with their category (#347).
  // A store-specific filter decides first for stores the generic gate cannot classify; null defers
  // to the classifier. Sets, bundles and listings that name no shade (a "Mystery Bag" typed "Nail
  // Polishes", #622) are skipped either way.
  const gate = classifyIngestedProduct({ title: asNonEmptyString(product.title), productType, tags });
  const storeVerdict = shopifyStoreProductVerdict(source, product, settings);
  const isPolish = storeVerdict ?? gate.accept;
  if (!isPolish || isBundle(tags) || gate.evidence === "set" || namesNoShade(asNonEmptyString(product.title), productType)) {
    return reject;
  }
  // A store filter that keeps a product the June tag blocklist rejected (Cirque tags shades and
  // coats with nail-art tutorial names such as "Abstract Dry Brush") gets the rule category, the
  // one materialization stores, instead of the gate's "accessory".
  const category =
    storeVerdict === true && gate.evidence === "legacy-tag"
      ? classifyProductCategory({
          shadeName: asNonEmptyString(product.title),
          products: [{ productType, tags }],
        }).category
      : gate.category;
  if (!retailerMode) {
    return { accept: true, category };
  }
  return gateRetailerListing(product, settings, source, tags, category);
}

/** The retailer-mode step of `gateShopifyProduct` for a product the shared gate accepted. */
function gateRetailerListing(
  product: ShopifyProduct,
  settings: SourceSettings,
  source: string,
  tags: string[],
  category: ProductCategory
): ShopifyGateResult {
  const brand = resolveRetailerVendor(product.vendor, settings.vendorAliases, shopifyBrandName(source), settings.kind);
  if (!brand) {
    return { accept: false, category: "accessory", vendorless: true };
  }
  // A title may start with the raw vendor rather than the alias-resolved brand ("Lippmann - Celeste").
  const rawVendor = asNonEmptyString(product.vendor);
  const title = parseRetailerTitle(asNonEmptyString(product.title) as string, brand, rawVendor ? [rawVendor] : []);
  if (!title || title.isSet) {
    return { accept: false, category: "accessory" };
  }
  return { accept: true, category, retailer: { kind: settings.kind, brand, title, tags } };
}

export interface ShopifyEnrichContext {
  baseUrl: string;
  brandName: string;
  /** The source's `vendorAliases` (brand mode: consulted before the raw vendor). */
  vendorAliases?: Record<string, string>;
  /** The connector source name (store title parsers and retailer release tags are per source). */
  source: string;
  storeCurrency: string | null;
  /** The category `gateShopifyProduct` returned for this product. */
  category: ProductCategory;
  /** The retailer listing `gateShopifyProduct` returned (retailer mode only). */
  retailer?: RetailerListing;
  /** The AI's stored answer for this product, reused while its brand and name are the same. */
  storedNameColor?: StoredNameColor;
}

/**
 * Builds the record for a product `gateShopifyProduct` accepted, including the AI color-name lookup
 * (skipped when `storedNameColor` still answers for the same brand and name).
 */
export async function enrichShopifyRecord(
  product: ShopifyProduct,
  context: ShopifyEnrichContext
): Promise<ConnectorProductRecord> {
  const { baseUrl, brandName, vendorAliases, source, storeCurrency, category: productCategory, retailer, storedNameColor } =
    context;
  const externalId = asNonEmptyString(product.id) as string;
  const rawTitle = asNonEmptyString(product.title) as string;
  // Retailer titles ("Vendor | Shade", or a retailer-mode "Brand Line - Shade - #CODE") are parsed
  // per store, then any " PPU" exclusive suffix is dropped for every source. The raw title stays in
  // normalized.rawTitle.
  const name = stripRetailerExclusiveSuffix(
    retailer ? retailer.title.shadeName : shopifyStoreShadeName(source, product) ?? rawTitle
  );
  // A brand store's title parser may also name the line the title carried (Le Mini Macaron).
  const storeProductLine = retailer ? null : shopifyStoreProductLine(source, product);
  // A mini of a polish the store also sells in the regular size (lib/other-size.ts).
  const otherSize = retailer ? null : storeOtherSize(source, rawTitle)?.size ?? null;
  const tags = retailer ? retailer.tags : storeTags(source, product.tags);
  const productType = asNonEmptyString(product.product_type);

  const handle = asNonEmptyString(product.handle);
  const vendor = retailer ? retailer.brand : resolveBrandStoreVendor(product.vendor, vendorAliases, brandName);
  // A retailer's tags are its own merchandising, not the brand's collections, and its listing
  // never sets the legacy finish identity key: canonical finishes come from the tags at
  // materialization (tags, then descriptors, then description text).
  const collections = retailer ? [] : extractTaggedValues(tags, "collection:");
  const finishes = retailer ? [] : extractFinishFromTags(tags, source);
  const tagColors = extractColorFromTags(tags);
  const images = normalizeShopifyImages(product.images);
  const imageUrls = images.map((image) => image.url);
  const variants = normalizeVariants(product.variants);

  // Extract vendor hex from variant options (stored as-is, even if suspicious)
  const vendorHex = extractHexFromProduct(product);
  let nameHex: string | null = null;
  let nameHexSource: "ai-lookup" | "builtin-lookup" | null = null;
  let nameHexAiFoundNone = false;
  let hexSource: string | null = null;

  if (vendorHex) {
    hexSource = "variant-option";
  }

  // Always try color name detection for name_hex (independent of vendor hex), with the shade's own
  // name. Never a variant option: that is a size, or Shopify's "Default Title" placeholder.
  const colorName = name;
  if (storedNameColor?.colorName === colorName && storedNameColor.brand === vendor) {
    nameHex = storedNameColor.nameHex;
    nameHexSource = storedNameColor.nameHexSource;
    nameHexAiFoundNone = nameHexSource !== "ai-lookup";
  } else {
    // Brand-aware lookup: "Mooncat Wildberry" is a specific product, not the
    // generic word, so hand the model the vendor, collection, description and tags.
    const aiResult = await detectHexFromColorName(colorName, {
      preferAi: true,
      context: {
        brand: vendor,
        productLine: retailer ? retailer.title.productLine : productType,
        collection: collections[0] ?? null,
        description: stripHtmlToText(asNonEmptyString(product.body_html)),
        tags,
        finishes,
      },
    });
    nameHexAiFoundNone = aiResult.aiFoundNone === true;
    if (aiResult.hex) {
      nameHex = aiResult.hex;
      nameHexSource = aiResult.provider === "azure-openai" ? "ai-lookup" : "builtin-lookup";
    }
  }
  hexSource ??= nameHexSource;

  const gtin = variants
    .map((variant) => asNonEmptyString(variant.barcode))
    .find((barcode): barcode is string => Boolean(barcode)) || null;
  // Description + descriptors for finish detection (#352); never shown to users.
  const { descriptionText, descriptors } = shopifyProductText(product);
  // Retailer drops carry their month as a tag ("Nov"); only retailer sources keep it.
  const releaseTags = SHOPIFY_TITLE_PARSER_SOURCES.includes(source)
    ? tags.filter((tag) => MONTH_ABBREVIATION_REGEX.test(tag))
    : null;
  // Brand list price: lowest available variant (else lowest variant), in the store currency.
  const { price, currency } = shopifyProductPrice(product.variants, storeCurrency);

  return {
    externalId,
    gtin,
    raw: product as Record<string, unknown>,
    normalized: {
      source: product.title, // Will be set by connector
      productId: externalId,
      brand: vendor,
      name,
      rawTitle,
      editionCap: parseEditionCap(descriptionText),
      ...(releaseTags ? { releaseTags } : {}),
      handle,
      productType,
      // Connector-gate category (#349); materialization re-classifies with the shade's finishes.
      productCategory,
      collections,
      finishes,
      tags,
      descriptionText,
      descriptors,
      tagColors,
      imageUrls,
      // Same images as imageUrls with the Shopify alt text / position kept, so
      // ingestion can pick the on-nail swatch for AI hex detection (lib/image-selection.ts).
      images,
      primaryImageUrl: imageUrls[0] || null,
      productUrl: handle ? `${baseUrl}/products/${handle}` : null,
      price,
      currency,
      variants,
      // Color data - three independent hex sources
      colorName,
      vendorHex: vendorHex || null,
      nameHex: nameHex || null,
      // Who answered for nameHex: only an AI answer is reused by later runs, a builtin guess is not.
      nameHexSource,
      // The AI knows no color for this name: later runs do not ask while the brand and name stay.
      ...(nameHexAiFoundNone ? { nameHexAiFoundNone } : {}),
      hexSource,
      createdAt: asNonEmptyString(product.created_at),
      updatedAt: asNonEmptyString(product.updated_at),
      publishedAt: asNonEmptyString(product.published_at),
      ...(storeProductLine ? { productLine: storeProductLine } : {}),
      ...(otherSize ? { otherSize } : {}),
      ...(retailer
        ? {
            productLine: retailer.title.productLine,
            vendorCode: retailer.title.vendorCode,
            listingTitle: rawTitle,
            discontinued: tags.some((tag) => RETAILER_DISCONTINUED_TAGS.has(tag.trim().toLowerCase())),
            kind: retailer.kind,
          }
        : {}),
    },
  };
}
