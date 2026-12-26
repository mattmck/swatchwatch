import type { AdminSourceListItem, ConnectorProtocol } from "swatchwatch-shared";

/**
 * How the admin console names and splits data sources. `data_source.name` (`OrlyShopify`) stays the
 * key jobs and requests use; an admin sees the brand's name and the shop system next to it.
 */
export type SourceGroup = "brand" | "retailer" | "feed" | "reference";

export const SOURCE_GROUPS: readonly SourceGroup[] = ["brand", "retailer", "feed", "reference"];

export const SOURCE_GROUP_LABELS: Record<SourceGroup, string> = {
  brand: "Brand store",
  retailer: "Retailer",
  feed: "Feed",
  reference: "Reference",
};

export const BRAND_STORES_TITLE = "Brand stores";
export const OTHER_SOURCES_TITLE = "Other sources";

/**
 * The stored kind, except that a source without a store's catalog (open data, lookups, manual entry)
 * is reference data: such rows have no kind, and a missing kind reads as `brand`.
 */
export function sourceGroup(source: Pick<AdminSourceListItem, "kind" | "needsStoreOk">): SourceGroup {
  return source.needsStoreOk ? source.kind : "reference";
}

/** The brand's catalog name for a brand's own store, else the source's display name. */
export function sourceLabel(source: Pick<AdminSourceListItem, "brandName" | "displayName">): string {
  return source.brandName ?? source.displayName;
}

const TYPE_LABELS: Record<ConnectorProtocol, string> = {
  // Holo Taco has a connector of its own, but the store is a Shopify store.
  HoloTaco: "Shopify",
  Shopify: "Shopify",
  WooCommerce: "WooCommerce",
  BigCartel: "Big Cartel",
  ProductFeed: "Product feed",
  SitemapJsonLd: "Sitemap",
  OpenBeautyFacts: "Open data",
  MakeupAPI: "Open data",
  GS1: "Barcode lookup",
  Custom: "Custom",
};

/** The shop system in plain words; a dash for a source nothing is fetched from. */
export function sourceTypeLabel(source: Pick<AdminSourceListItem, "connector" | "fetchable">): string {
  return source.fetchable ? TYPE_LABELS[source.connector] : "—";
}

export interface BrandStores {
  brand: string;
  sources: AdminSourceListItem[];
}

/** Brands with their own stores (a brand stands where its first store was), then every other source. */
export function groupByBrand(sources: readonly AdminSourceListItem[]): {
  brandStores: BrandStores[];
  others: AdminSourceListItem[];
} {
  const brands = new Map<string, BrandStores>();
  const others: AdminSourceListItem[] = [];
  for (const source of sources) {
    if (sourceGroup(source) !== "brand") {
      others.push(source);
      continue;
    }
    const brand = sourceLabel(source);
    const entry = brands.get(brand);
    if (entry) entry.sources.push(source);
    else brands.set(brand, { brand, sources: [source] });
  }
  return { brandStores: [...brands.values()], others };
}

/** A source an admin can pick for a job. */
export interface PickableSource {
  name: string;
  label: string;
  type: string | null;
  group: SourceGroup | null;
  /** Its row in the admin list, for the counts and last job; null when that list is missing it. */
  details: AdminSourceListItem | null;
}

/** Names for the sources a job can run on; one the admin list lacks keeps its stored name. */
export function pickableSources(
  available: ReadonlyArray<{ name: string }>,
  adminSources: readonly AdminSourceListItem[] | null
): PickableSource[] {
  const byName = new Map((adminSources ?? []).map((source) => [source.name, source]));
  return available.map(({ name }) => {
    const details = byName.get(name) ?? null;
    return details
      ? { name, label: sourceLabel(details), type: sourceTypeLabel(details), group: sourceGroup(details), details }
      : { name, label: name, type: null, group: null, details };
  });
}

/** Brand stores apart from the rest, each by label, then type (a brand's stores stand together). */
export function splitSources<T extends Pick<PickableSource, "label" | "type" | "group">>(
  sources: readonly T[]
): { brandStores: T[]; others: T[] } {
  const sorted = [...sources].sort(
    (a, b) => a.label.localeCompare(b.label) || (a.type ?? "").localeCompare(b.type ?? "")
  );
  return {
    brandStores: sorted.filter((source) => source.group === "brand"),
    others: sorted.filter((source) => source.group !== "brand"),
  };
}
