# Failed color-name AI calls during bulk ingestion, 2026-12-25 (#654)

**What failed.** For every Shopify product, ingestion asks gpt-4o-mini (deployment `hex-detector`) for
a hex from the shade's name, brand and description, and stores it as `shade.name_hex`
(`detectHexFromColorName` in `lib/connectors/color-name-detection.ts`). In the part of the run that
telemetry covers, 1,958 of 12,972 calls failed (15%).

**Why.** A page of up to 100 products sent all its lookups at once, each on its own connection. New
connections then timed out. A smaller group was rate limited.

**What was lost.** Little: 45 active shades have no name color because of it, 7 of them no color at
all. A later run fills them. The failures cost no tokens.

**What this change does.** At most 16 lookups run at once per worker, each gets one retry after a
wait, and the cause is logged. The rate limit is still tight, because almost every lookup asks for a
color the catalog already has. That is the next thing to fix (see Options).

## Coverage

The run was 64 jobs from 01:34 UTC. Log lines exist until about 02:52, when 55 jobs had finished.
Azure OpenAI metrics and the database cover the whole run. After 02:52 there were no more 429s, and
none of the 1,116 products stored after that lacks a name color, so the failures belong to the first
78 minutes.

## Causes, ranked

| Cause | Calls | Share | When |
|---|---|---|---|
| `fetch failed`: the connection could not be opened | 1,689 | 86% | bursts, 01:39 to 02:24 |
| HTTP 429: over the deployment's rate limit | 269 | 14% | one burst, 02:28:08 to 02:28:21 |
| Content filter, bad request, timeout after connecting, missing deployment | 0 | 0% | |

**Connections.** The old log line left out the cause of `fetch failed`, so this is inferred:

- Failures come in groups of up to 100, one page's worth, on workers reading full pages in quick
  succession (Harlow & Co, Orly, Color Club).
- Each group is followed about 10.5 seconds later by a second group of the same size. The default
  connection timeout is 10 seconds.
- None of these calls appears in the Azure OpenAI metrics, so they never arrived.
- The Consumption plan limits outbound connections to a single host, and image storage failed the same
  way before its connections were capped (#422, `lib/storage-http.ts`).

**Rate limit.** Three workers each pulled a page within 14 seconds. A lookup averages about 800 tokens,
so a page of 100 is about 80,000 of the 100,000 tokens a minute the deployment allows. The whole run
averaged close to that limit.

**Calls were doubled.** When a lookup failed, the code asked again at once, by accident: the
"unknown name" fallback repeated the call that had just failed. So 1,958 failed calls are roughly
1,000 failed lookups. There was no wait, and `Retry-After` was ignored.

## What a failed item ends up with

- **The shade already has a name color:** nothing changes. Ingestion only fills an empty `name_hex`
  unless the job overwrites colors, and no job in this run did.
- **It has none:** it stays empty, or gets a built-in guess if its name contains a common color word.
  Of 44 products that got a guess, one was a new shade; a stored guess is not replaced later.
- **Later:** nothing retries within the job, and no backfill fills `name_hex`. The next ingestion of
  that source does, as long as the store still lists the product.

Of 9,787 products looked up in the run, 663 ended without a name color. 45 of their shades have none
stored:

| Source | Products without an answer | Shades with no name color | Of those, no color at all |
|---|---|---|---|
| HarlowAndCoShopify | 281 | 27 | 3 |
| OrlyShopify | 138 | 0 | 0 |
| CrackedPolishShopify | 72 | 3 | 0 |
| ColorClubShopify | 52 | 8 | 0 |
| CupcakePolishShopify | 46 | 3 | 3 |
| LeMiniMacaronShopify | 32 | 0 | 0 |
| ZombieClawPolishShopify | 25 | 0 | 0 |
| CirqueColorsShopify | 10 | 1 | 0 |
| ModelonesShopify | 4 | 2 | 1 |
| LondontownShopify | 3 | 1 | 0 |

**Across dev**, 2,287 of 14,288 active shades have no name color, and 261 have no color of any kind.
Most of the 2,287 were never looked up, which is a different gap:

| Shades with no name color | Count | No color at all |
|---|---|---|
| No listing from a connector that does the lookup (Holo Taco, OPI, ILNP, Picture Polish, the Big Cartel stores, seed data) | 1,821 | 218 |
| Has a listing from a connector that does | 466 | 43 |

Of the 466, 325 have a Beyond Polish listing and 43 a Mooncat one. Neither store was read in this run.

**What a tester would notice:** almost nothing. The name color is shown only when a shade has no store
or detected color, and color search ranks it after every measured color. The 7 shades with no color
show no swatch, come last in color search and match no color-family filter.

## Cost

| | Per run |
|---|---|
| Failed calls | $0: they never arrived or were refused. About 20 seconds of waiting per affected page |
| Successful calls | 14,013 calls, 10.9 million tokens in and 0.33 million out: about $1.83 |
| Calls that could change the catalog | a few hundred: 212 shades were created by these connectors |

Nightly, that is about $55 a month per environment, nearly all for answers that are thrown away. About
a third of the lookups are repeats within the run: when a job continues in a new worker, it reads its
current page again and asks for all 100 names again.

## Production

Production would fail the same way. It has the same plan (Consumption, at most 3 instances), the same
`hex-detector` deployment (100,000 tokens and 1,000 requests a minute) and has not run a bulk
ingestion in the last 30 days (11 calls in total). It has no other model for live calls, so
a tester's Rapid Add scan shares that limit with a running ingestion.

## What this change does

- At most 16 lookups at once per worker. In a local test against a fake server, a page of 100 opened 32
  connections instead of 100.
- One retry for connection failures, 429 and 5xx, after half a second or the server's `Retry-After`
  (at most 10 seconds). Two attempts keep a page under about 2.5 minutes when the service is down.
- The accidental second call is gone, also when the model answers that it has no color.
- The log line includes the cause, for example `UND_ERR_CONNECT_TIMEOUT`.

The prompt is unchanged. Not yet measured on a deployed run.

## Options for what is left

| Option | Effect | Cost |
|---|---|---|
| **Reuse the stored answer** when a product's name has not changed (`external_product.normalized_json` already holds it) | About 14,000 calls a run become a few hundred; ends the 429s and the repeats | A small code change; saves about $1.80 a run |
| Raise `hex-detector` capacity (100 to 200) in both environments | Room for three workers at once | $0 fixed: billed per token. Needs free quota in the region |
| Do nothing more | Some 429s remain when workers collide; the next run fills the gaps | About $55 a month if nightly |

**Update, 2026-12-26:** reusing stored answers is built (#902). Its saving has not been measured on a
deployed run yet.

**Recommendation:** ship this change, then reuse stored answers before the nightly refresh is turned on
in production. Leave the capacity alone unless 429s remain after that.

No backfill is needed or available for the 45 shades: the next ingestion of those sources fills them.

## Not determined

- The error code behind `fetch failed`. The next run will log it.
- Whether 16 is the best limit. It is the value image storage uses.
- Why the 368 Beyond Polish and Mooncat shades have no name color. Earlier runs may have failed the
  same way; their logs were not checked.

## Queries

Application Insights, 01:30 to 03:10 UTC:

```kusto
// Failures by message, then by worker and 10 seconds (shows the pairs)
traces | where message startswith "[color-name-detection]"
| summarize count(), min(timestamp), max(timestamp) by message
traces | where message startswith "[color-name-detection]"
| summarize count() by cloud_RoleInstance, bin(timestamp, 10s), substring(message, 0, 45)
```

Azure OpenAI account metrics (`az monitor metrics list --resource <account id>`): `AzureOpenAIRequests`
with `--filter "StatusCode eq '*' and ModelDeploymentName eq 'hex-detector'"` (11,014 succeeded and 269
got 429 from 01:34 to 02:52; 14,013 succeeded from 01:34 to 04:34), `ProcessedPromptTokens` and
`GeneratedTokens`. Prices: Azure's public price list, gpt-4o-mini Global ($0.15 and $0.60 per million).

Database:

```sql
-- Products whose last lookup in the run gave nothing, and their shades
SELECT d.name, count(DISTINCT ep.external_product_id) AS products,
       count(DISTINCT s.shade_id) FILTER (WHERE s.name_hex IS NULL) AS no_name_color,
       count(DISTINCT s.shade_id) FILTER (WHERE s.name_hex IS NULL AND s.detected_hex IS NULL
                                            AND s.vendor_hex IS NULL) AS no_color
FROM external_product ep
JOIN data_source d USING (data_source_id)
LEFT JOIN shade_source_product sp USING (external_product_id)
LEFT JOIN shade s ON s.shade_id = sp.shade_id AND s.status = 'active'
WHERE ep.fetched_at >= '2026-12-25 01:34' AND ep.fetched_at < '2026-12-25 05:30'
  AND ep.normalized_json->>'colorName' IS NOT NULL AND ep.normalized_json->>'nameHex' IS NULL
GROUP BY 1 ORDER BY 2 DESC;

-- Active shades without a name color
SELECT count(*), count(*) FILTER (WHERE name_hex IS NULL) AS no_name_color,
       count(*) FILTER (WHERE name_hex IS NULL AND detected_hex IS NULL AND vendor_hex IS NULL) AS no_color
FROM shade WHERE status = 'active' AND merged_into_shade_id IS NULL;
```
