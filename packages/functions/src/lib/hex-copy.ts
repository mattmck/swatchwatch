import { HEX_DETECTION_METHOD_VISION_DIRECT } from "./ai-color-detection";
import { thermalCheckHoldsSql } from "./extra-color";

/**
 * Copies the colors the current AI model read in one environment to the same polishes in another,
 * so a photo is paid for once. A polish is matched by a store listing both have (source name and
 * the store's own product id), never by shade id. The sender's color always wins, except over a
 * thermal whose two colors an admin checked here: its first color is the detected one, and another
 * there would undo the check (#1070, the rule of `lib/hex-remeasure.ts` and `lib/hex-reread.ts`).
 */

type Row = Record<string, unknown>;
type QueryFn = (sql: string, params: unknown[]) => Promise<{ rows: Row[] }>;
type TransactionFn = <T>(work: (client: { query: QueryFn }) => Promise<T>) => Promise<T>;

export interface HexCopyItem {
  /** `<source name>|<external id>` of every listing of the shade. */
  listings: string[];
  hex: string;
  confidence: number | null;
  model: string;
  promptVersion: string | null;
  readAt: string;
}

export interface HexCopyResult {
  dryRun: boolean;
  received: number;
  /** Items no active shade here has a listing of. The other counts are shades. */
  unmatched: number;
  /** Matched shades with a store color, another category, a checked thermal pair, or already this color. */
  unchanged: number;
  updated: number;
  /** The old hex is stored nowhere else, so this list is the way back. */
  changes: { shadeId: number; from: string | null; to: string }[];
}

export const MAX_HEX_COPY_ITEMS = 1000;
const HEX = /^#[0-9A-F]{6}$/i;

export function parseHexCopyItems(value: unknown): HexCopyItem[] | string {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HEX_COPY_ITEMS) {
    return `items must be an array of 1 to ${MAX_HEX_COPY_ITEMS} colors`;
  }
  const items: HexCopyItem[] = [];
  for (const entry of value as Record<string, unknown>[]) {
    const { listings, hex, confidence = null, model, promptVersion = null, readAt } = entry ?? {};
    const valid =
      Array.isArray(listings) &&
      listings.length > 0 &&
      listings.every((listing) => typeof listing === "string" && listing.includes("|")) &&
      typeof hex === "string" &&
      HEX.test(hex) &&
      (confidence === null || (typeof confidence === "number" && confidence >= 0 && confidence <= 1)) &&
      typeof model === "string" &&
      model.length > 0 &&
      (promptVersion === null || typeof promptVersion === "string") &&
      typeof readAt === "string" &&
      !Number.isNaN(Date.parse(readAt));
    if (!valid) return `items[${items.length}] is not a color with its listings`;
    items.push({ listings, hex: hex.toUpperCase(), confidence, model, promptVersion, readAt } as HexCopyItem);
  }
  return items;
}

/** One keyset page of the colors `models` read (unsnapped), with each shade's store listings. */
export async function exportHexes(
  query: QueryFn,
  options: { afterShadeId: number; limit: number; models: string[] }
): Promise<{ items: HexCopyItem[]; nextAfterShadeId: number | null }> {
  const { rows } = await query(
    `SELECT s.shade_id::text AS "shadeId",
            s.detected_hex AS hex,
            s.detected_hex_confidence::float8 AS confidence,
            s.detected_hex_model AS model,
            s.detected_hex_prompt_version AS "promptVersion",
            s.detected_hex_at AS "readAt",
            ARRAY(
              SELECT ds.name || '|' || ep.external_id
              FROM shade_source_product ssp
              JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
              JOIN data_source ds ON ds.data_source_id = ep.data_source_id
              WHERE ssp.shade_id = s.shade_id AND ep.external_id IS NOT NULL
              ORDER BY 1
            ) AS listings
     FROM shade s
     WHERE s.shade_id > $1
       AND s.status = 'active'
       AND s.product_category = 'color'
       AND s.vendor_hex IS NULL
       AND s.detected_hex IS NOT NULL
       AND s.detected_hex_method = $4
       AND s.detected_hex_model = ANY($3::text[])
     ORDER BY s.shade_id
     LIMIT $2`,
    [options.afterShadeId, options.limit, options.models, HEX_DETECTION_METHOD_VISION_DIRECT]
  );
  return {
    items: rows
      .filter((row) => (row.listings as string[]).length > 0)
      .map((row) => ({
        listings: row.listings as string[],
        hex: String(row.hex).toUpperCase(),
        confidence: (row.confidence as number | null) ?? null,
        model: String(row.model),
        promptVersion: (row.promptVersion as string | null) ?? null,
        readAt: new Date(row.readAt as string | Date).toISOString(),
      })),
    nextAfterShadeId: rows.length === options.limit ? Number(rows[rows.length - 1].shadeId) : null,
  };
}

export async function applyHexCopy(
  query: QueryFn,
  items: readonly HexCopyItem[],
  dryRun: boolean,
  /** The handler passes the pool's; without one the write runs on `query` (unit tests). */
  transaction: TransactionFn = (work) => work({ query })
): Promise<HexCopyResult> {
  const { rows } = await query(
    `SELECT DISTINCT ds.name || '|' || ep.external_id AS listing,
            s.shade_id::text AS "shadeId",
            s.detected_hex AS hex,
            s.detected_hex_model AS model,
            (s.vendor_hex IS NULL AND s.product_category = 'color'
             AND NOT ${thermalCheckHoldsSql("s.shade_id")}) AS writable
     FROM unnest($1::text[]) AS wanted(listing)
     JOIN data_source ds ON ds.name = split_part(wanted.listing, '|', 1)
     JOIN external_product ep
       ON ep.data_source_id = ds.data_source_id
      AND ep.external_id = substr(wanted.listing, length(ds.name) + 2)
     JOIN shade_source_product ssp ON ssp.external_product_id = ep.external_product_id
     JOIN shade s ON s.shade_id = ssp.shade_id AND s.status = 'active'`,
    [[...new Set(items.flatMap((item) => item.listings))]]
  );
  const shadesByListing = new Map<string, Row[]>();
  for (const row of rows) {
    const listing = String(row.listing);
    shadesByListing.set(listing, [...(shadesByListing.get(listing) ?? []), row]);
  }

  const result: HexCopyResult = {
    dryRun, received: items.length, unmatched: 0, unchanged: 0, updated: 0, changes: [],
  };
  // Every shade here with one of the listings is that polish, also when it is stored twice here;
  // when the sender has it twice, the first color is taken.
  const writes = new Map<number, { shadeId: number; from: string | null; item: HexCopyItem }>();
  const seen = new Set<number>();
  for (const item of items) {
    const shades = item.listings.flatMap((listing) => shadesByListing.get(listing) ?? []);
    if (shades.length === 0) result.unmatched += 1;
    for (const shade of shades) {
      const shadeId = Number(shade.shadeId);
      if (seen.has(shadeId)) continue;
      seen.add(shadeId);
      const from = (shade.hex as string | null) ?? null;
      if (!shade.writable || (from?.toUpperCase() === item.hex && shade.model === item.model)) result.unchanged += 1;
      else writes.set(shadeId, { shadeId, from, item });
    }
  }

  let written = new Set(writes.keys());
  if (!dryRun && writes.size > 0) {
    const shadeIds = [...writes.keys()].sort((a, b) => a - b);
    const updated = await transaction(async (client) => {
      // The locks first, in a statement of their own, or an UPDATE that waited for an admin's check
      // would not see it (#1149, lib/hex-remeasure.ts).
      await client.query(`SELECT 1 FROM shade WHERE shade_id = ANY($1::bigint[]) ORDER BY shade_id FOR UPDATE`, [shadeIds]);
      return client.query(
      `UPDATE shade s
       SET detected_hex = c.hex, detected_hex_confidence = c.confidence, detected_hex_method = $2,
           detected_hex_model = c.model, detected_hex_prompt_version = c."promptVersion",
           detected_hex_at = c."readAt", updated_at = now()
       FROM jsonb_to_recordset($1::jsonb) AS c(
         "shadeId" bigint, "from" text, hex text, confidence numeric, model text, "promptVersion" text, "readAt" timestamptz
       )
       WHERE s.shade_id = c."shadeId" AND s.detected_hex IS NOT DISTINCT FROM c."from" AND s.vendor_hex IS NULL
         AND NOT ${thermalCheckHoldsSql("s.shade_id")}
       RETURNING s.shade_id::text AS "shadeId"`,
      [
        JSON.stringify([...writes.values()].map(({ shadeId, from, item: { listings: _listings, ...color } }) => ({ shadeId, from, ...color }))),
        HEX_DETECTION_METHOD_VISION_DIRECT,
      ]
      );
    });
    written = new Set(updated.rows.map((row) => Number(row.shadeId)));
  }
  for (const { shadeId, from, item } of writes.values()) {
    if (!written.has(shadeId)) {
      // Changed or checked by somebody else since the SELECT.
      result.unchanged += 1;
      continue;
    }
    result.updated += 1;
    result.changes.push({ shadeId, from, to: item.hex });
  }
  return result;
}
