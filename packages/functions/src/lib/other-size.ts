/**
 * Another bottle size of a polish the same store also lists ("You're On Sapphire Breathable 11mL"
 * beside "You're On Sapphire"). The connector strips the size from the name and stores it as
 * `normalized_json.otherSize`, so both products resolve to one shade.
 *
 * One of the shade's listings describes it: a regular size, else (a polish sold only small) the
 * size with the lowest `external_product_id`. The others are links: they add the store page and
 * their barcodes and write nothing else, or two products would take turns replacing the shade's
 * name, picture and category on every run.
 */
import type { PoolClient } from "pg";

/** True when the shade has another live listing of this store that describes it instead of this size. */
export async function isSecondarySizeListing(
  client: Pick<PoolClient, "query">,
  args: { shadeId: number; dataSourceId: number; externalId: string }
): Promise<boolean> {
  const describing = await client.query(
    `SELECT 1
     FROM shade_source_product ssp
     JOIN external_product ep ON ep.external_product_id = ssp.external_product_id
     WHERE ssp.shade_id = $1
       AND ep.data_source_id = $2
       AND ep.external_id <> $3
       AND ep.missing_since IS NULL
       AND (
         ep.normalized_json ->> 'otherSize' IS NULL
         OR ep.external_product_id < (
           SELECT own.external_product_id
           FROM external_product own
           WHERE own.data_source_id = $2 AND own.external_id = $3
         )
       )
     LIMIT 1`,
    [args.shadeId, args.dataSourceId, args.externalId]
  );
  return describing.rows.length > 0;
}
