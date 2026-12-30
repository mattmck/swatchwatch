/**
 * Listing freshness: after a complete store catalog fetch, `external_product` rows of that
 * source that are no longer in the catalog get `missing_since` (they stop being buy links);
 * rows that are in it are live again. An incomplete or empty fetch changes nothing, so a
 * truncated download can never retire listings. Neither does a fetch that would take away more than
 * half of the source's live listings: a store that answers with a sliver of its catalog looks complete,
 * and every polish would lose its buy link until the next good run. The run after a refused one is
 * believed: a store that really dropped its range, or moved to other product ids, still says so then.
 */
import type { PoolClient } from "pg";

export interface ConnectorCatalogIds {
  /** Every product id in the fetched catalog, before any filter. */
  externalIds: string[];
  /** True only when the fetch reached the end of the store's catalog. */
  complete: boolean;
}

export interface ListingFreshnessResult {
  marked: number;
  cleared: number;
  skipped: boolean;
  /** Set when too many listings are gone at once: how many would have been marked, of how many live. */
  refused?: { wouldMark: number; live: number };
}

/** A small source may well replace most of its catalog; a larger one that loses over half is a bad fetch. */
const GUARDED_LIVE_LISTINGS = 40;

/** Whether the source's last finished run that looked at its listings (not this job) refused to retire them. */
async function previousRunWasRefused(
  client: Pick<PoolClient, "query">,
  dataSourceId: number,
  jobId: number | undefined
): Promise<boolean> {
  const previous = await client.query<{ refused: boolean | null }>(
    `SELECT metrics_json ? 'listingsRefused' AS refused
     FROM ingestion_job
     WHERE data_source_id = $1
       AND ingestion_job_id <> $2
       AND metrics_json ? 'listingsMarkedMissing'
       AND finished_at IS NOT NULL
     ORDER BY finished_at DESC
     LIMIT 1`,
    [dataSourceId, jobId ?? 0]
  );
  return previous.rows[0]?.refused === true;
}

export async function markExternalProductsMissing(
  client: Pick<PoolClient, "query">,
  dataSourceId: number,
  catalog: ConnectorCatalogIds,
  options: { jobId?: number } = {}
): Promise<ListingFreshnessResult> {
  if (!catalog.complete || catalog.externalIds.length === 0) {
    return { marked: 0, cleared: 0, skipped: true };
  }

  const counts = await client.query<{ live: number; gone: number }>(
    `SELECT count(*)::int AS live,
            (count(*) FILTER (WHERE external_id NOT IN (SELECT unnest($2::text[]))))::int AS gone
     FROM external_product
     WHERE data_source_id = $1
       AND external_id IS NOT NULL
       AND missing_since IS NULL`,
    [dataSourceId, catalog.externalIds]
  );
  const { live = 0, gone = 0 } = counts.rows?.[0] ?? {};
  const suspicious = live >= GUARDED_LIVE_LISTINGS && gone * 2 > live;
  if (suspicious && !(await previousRunWasRefused(client, dataSourceId, options.jobId))) {
    return { marked: 0, cleared: 0, skipped: true, refused: { wouldMark: gone, live } };
  }

  const marked = await client.query(
    `UPDATE external_product
     SET missing_since = COALESCE(missing_since, now())
     WHERE data_source_id = $1
       AND external_id IS NOT NULL
       AND external_id NOT IN (SELECT unnest($2::text[]))`,
    [dataSourceId, catalog.externalIds]
  );
  const cleared = await client.query(
    `UPDATE external_product
     SET missing_since = NULL
     WHERE data_source_id = $1
       AND external_id = ANY($2::text[])
       AND missing_since IS NOT NULL`,
    [dataSourceId, catalog.externalIds]
  );

  return { marked: marked.rowCount ?? 0, cleared: cleared.rowCount ?? 0, skipped: false };
}

/** Marks these listings as no longer listed: they came from a saved list, not from the store. */
export async function markListingsUnlisted(
  client: Pick<PoolClient, "query">,
  dataSourceId: number,
  externalIds: string[]
): Promise<void> {
  await client.query(
    `UPDATE external_product
     SET missing_since = COALESCE(missing_since, now())
     WHERE data_source_id = $1 AND external_id = ANY($2::text[])`,
    [dataSourceId, externalIds]
  );
}
