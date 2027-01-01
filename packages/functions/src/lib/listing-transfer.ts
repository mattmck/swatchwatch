import { protocolOfName } from "./connectors/registry";

/**
 * Copies polishes one environment has and another lacks, as the store listings they came from
 * (`external_product.raw_json`): the other environment runs them through its own import job, so
 * duplicates, photos and AI colors are handled like any store run. For stores that have closed and
 * products a store no longer lists, which an import can no longer read.
 */

type Row = Record<string, unknown>;
type QueryFn = (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>;

export interface ListingKeys {
  /** `external_id`s stored per source name. */
  listings: Record<string, string[]>;
  /** `<brand, lower-cased>|<name_key>` of every active shade. */
  shades: string[];
}

export interface TransferListing {
  externalProductId: number;
  source: string;
  externalId: string;
  shadeId: number;
  brand: string;
  name: string;
  /** The shade's key as in `ListingKeys.shades`. */
  shadeKey: string;
  /** The stored store photo, for a picture the store has deleted since. */
  storageUrl: string | null;
  raw: Record<string, unknown>;
}

export const MAX_TRANSFER_PRODUCTS = 2000;

/** Protocols whose connector reads a saved product list, and how a stored `raw_json` goes into it. */
export function toSavedProduct(source: string, raw: Record<string, unknown>): Record<string, unknown> | null {
  switch (protocolOfName(source)) {
    case "Shopify":
    case "WooCommerce":
      return raw;
    case "BigCartel":
      return { product: raw, store: { url: null, currency: null } };
    default:
      return null;
  }
}

/** The store's own id of a raw product, the `external_id` its connector gives it. */
export function rawExternalId(source: string, raw: Record<string, unknown>): string | null {
  const id = protocolOfName(source) === "BigCartel" ? raw.permalink : raw.id;
  return typeof id === "string" || typeof id === "number" ? String(id).trim() || null : null;
}

export async function loadListingKeys(query: QueryFn): Promise<ListingKeys> {
  const [listings, shades] = await Promise.all([
    query(
      `SELECT ds.name AS source, array_agg(ep.external_id) AS ids
       FROM external_product ep
       JOIN data_source ds ON ds.data_source_id = ep.data_source_id
       WHERE ep.external_id IS NOT NULL
       GROUP BY ds.name`,
      []
    ),
    query(
      `SELECT DISTINCT lower(b.name_canonical) || '|' || s.name_key AS key
       FROM shade s
       JOIN brand b ON b.brand_id = s.brand_id
       WHERE s.status = 'active'`,
      []
    ),
  ]);
  return {
    listings: Object.fromEntries(listings.rows.map((row) => [String(row.source), row.ids as string[]])),
    shades: shades.rows.map((row) => String(row.key)),
  };
}

/**
 * One keyset page of the listings of active catalog shades (never a user's own shade).
 *
 * Shades from before links were recorded have no `shade_source_product` row, though their listing is
 * stored. Such a listing's shade is found by its photo: `buildBlobName` (`lib/blob-storage.ts`) names
 * the file `<source>/<external id>-<checksum>`. Only shades without any link are found this way, so a
 * listing that moved on to another shade never brings its old copy along.
 */
export async function exportListings(
  query: QueryFn,
  options: { afterId: number; limit: number }
): Promise<{ listings: TransferListing[]; nextAfterId: number | null }> {
  const { rows } = await query(
    `WITH photo AS (
       SELECT DISTINCT ON (key) key, shade_id
       FROM (
         SELECT (regexp_match(ia.storage_url, '/([^/]+/[^/]+)-[0-9a-f]{12}[.][a-z]+$'))[1] AS key,
                sw.shade_id, sw.swatch_id
         FROM shade s
         JOIN swatch sw ON sw.shade_id = s.shade_id AND sw.swatch_type = 'source_product'
         JOIN image_asset ia ON ia.image_id = sw.image_id_original AND ia.owner_type = 'source'
         WHERE s.status = 'active'
           AND NOT EXISTS (SELECT 1 FROM shade_source_product ssp WHERE ssp.shade_id = s.shade_id)
       ) stored
       WHERE key IS NOT NULL
       ORDER BY key, swatch_id DESC
     )
     SELECT ep.external_product_id::text AS "externalProductId",
            ds.name AS source,
            ep.external_id AS "externalId",
            s.shade_id::text AS "shadeId",
            b.name_canonical AS brand,
            s.shade_name_canonical AS name,
            lower(b.name_canonical) || '|' || s.name_key AS "shadeKey",
            (SELECT ia.storage_url
             FROM swatch sw
             JOIN image_asset ia ON ia.image_id = sw.image_id_original
             WHERE sw.shade_id = s.shade_id AND ia.owner_type = 'source'
             ORDER BY COALESCE(sw.swatch_type = 'source_product', false) DESC, sw.swatch_id DESC
             LIMIT 1) AS "storageUrl",
            ep.raw_json AS raw
     FROM external_product ep
     JOIN data_source ds ON ds.data_source_id = ep.data_source_id
     LEFT JOIN LATERAL (
       SELECT shade_id FROM shade_source_product
       WHERE external_product_id = ep.external_product_id
       ORDER BY last_seen_at DESC, shade_id
       LIMIT 1
     ) link ON true
     LEFT JOIN photo
       ON link.shade_id IS NULL
      AND photo.key = regexp_replace(lower(ds.name), '[^a-z0-9-]', '-', 'g') || '/'
                   || regexp_replace(lower(ep.external_id), '[^a-z0-9-]', '-', 'g')
     JOIN shade s ON s.shade_id = COALESCE(link.shade_id, photo.shade_id)
     JOIN brand b ON b.brand_id = s.brand_id
     WHERE ep.external_product_id > $1
       AND ep.external_id IS NOT NULL
       AND s.status = 'active'
       AND s.created_by_user_id IS NULL
     ORDER BY ep.external_product_id
     LIMIT $2`,
    [options.afterId, options.limit]
  );
  const listings = rows.map((row) => ({
    externalProductId: Number(row.externalProductId),
    source: String(row.source),
    externalId: String(row.externalId),
    shadeId: Number(row.shadeId),
    brand: String(row.brand),
    name: String(row.name),
    shadeKey: String(row.shadeKey),
    storageUrl: (row.storageUrl as string | null) ?? null,
    raw: (row.raw ?? {}) as Record<string, unknown>,
  }));
  return {
    listings,
    nextAfterId: rows.length === options.limit ? listings[listings.length - 1].externalProductId : null,
  };
}

/** The products of `raws` this environment has no listing for yet (what it has is newer), one per store id. */
export async function newListings(
  query: QueryFn,
  dataSourceId: number,
  source: string,
  raws: readonly Record<string, unknown>[]
): Promise<{ products: Record<string, unknown>[]; externalIds: string[]; known: number; invalid: number }> {
  const byId = new Map<string, Record<string, unknown>>();
  let invalid = 0;
  for (const raw of raws) {
    const id = rawExternalId(source, raw);
    const product = id && toSavedProduct(source, raw);
    if (id && product) byId.set(id, product);
    else invalid += 1;
  }
  const { rows } = await query(
    `SELECT external_id AS id FROM external_product WHERE data_source_id = $1 AND external_id = ANY($2::text[])`,
    [dataSourceId, [...byId.keys()]]
  );
  for (const row of rows) byId.delete(String(row.id));
  return { products: [...byId.values()], externalIds: [...byId.keys()], known: rows.length, invalid };
}
