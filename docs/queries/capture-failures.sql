-- Where real Rapid Add scans end up (launch-plan D4, #537): two result sets.
--   (a) per day: matched / ask / not in catalog / unmatched, plus unfinished and unknown
--   (b) per brand: "not in catalog" (what to ingest next) and "brand not resolved"
--
-- Read-only: SELECTs inside a READ ONLY transaction. Covers the last 28 days (UTC days, by when the
-- scan ended; change `interval '28 days'` in both queries).
--
--   psql "$DATABASE_URL" -f docs/queries/capture-failures.sql
--
-- Needs no telemetry: it reads the resolver verdict stored with each capture_session. Which stage
-- stopped a scan is only in Application Insights: docs/queries/capture-stage-failed.kql.
--
-- Definitions:
--   scan            a capture_session that took at least one photo and has ended (outcome IS NOT
--                   NULL). A scan nobody finished counts from 24 hours after its last activity, so
--                   the newest day is incomplete. Bottle-eval runs are left out; the owner's own
--                   and other test scans are not.
--   verdict         what the photos came to, before the user did anything about it: a card created
--                   or a name typed afterwards does not make a scan matched. Same rule as
--                   `describeScan` in packages/functions/src/lib/capture-failure.ts.
--     ask             a pick list
--     not_in_catalog  the create card
--     unmatched       nothing to offer
--     unfinished      the user left while a photo (other than the box or a second look at the
--                     glass) was still asked for; a match counts here only while a required
--                     photo was outstanding and the polish was not saved
--     unknown         no usable verdict stored: the bottle flow was off, or the polish was saved
--                     through the create route before #537 shipped (that save replaced the verdict)
--   brand           the catalog brand, else the text the label reader produced. A typed brand the
--                   catalog lacks shows as "(typed, not in catalog)", never as the text.

BEGIN TRANSACTION READ ONLY;

-- (a) Per day.
WITH ended AS (
  SELECT
    (cs.ended_at AT TIME ZONE 'UTC')::date AS day,
    cs.outcome,
    COALESCE(cs.metadata->'resolver'->'previous', cs.metadata->'resolver') AS resolver,
    cs.metadata->'bottle'->'lastNextFrame' AS pending
  FROM capture_session cs
  WHERE cs.outcome IS NOT NULL
    AND cs.ended_at >= now() - interval '28 days'
    AND cs.metadata->>'source' IS DISTINCT FROM 'bottle-eval'
    -- jsonb comparison, no cast: a client can start a session with any metadata.
    AND COALESCE(
      cs.metadata->'resolver'->'previous'->'audit'->'frameCount',
      cs.metadata->'resolver'->'audit'->'frameCount',
      cs.metadata->'pipeline'->'ingest'->'framesReceived'
    ) > '0'::jsonb
),
scans AS (
  SELECT day, outcome,
    CASE
      WHEN resolver->>'step' LIKE 'matched\_%' THEN
        CASE
          WHEN pending->>'optional' = 'false' AND resolver->>'finalizedAt' IS NULL AND outcome NOT IN ('added', 'wishlisted')
            THEN 'unfinished'
          ELSE 'matched'
        END
      WHEN pending->>'surface' <> 'box' AND pending->>'reason' <> 'tie_break' AND resolver->>'finalizedAt' IS NULL THEN 'unfinished'
      WHEN resolver->>'step' = 'needs_user_candidate_selection' THEN 'ask'
      WHEN resolver->>'step' = 'create_card' THEN 'not_in_catalog'
      WHEN resolver->>'step' IN ('needs_brand_and_shade', 'unmatched_after_resolver') THEN 'unmatched'
      ELSE 'unknown'
    END AS verdict
  FROM ended
)
SELECT
  day,
  count(*) AS scans,
  count(*) FILTER (WHERE verdict = 'matched') AS matched,
  count(*) FILTER (WHERE verdict = 'ask') AS ask,
  count(*) FILTER (WHERE verdict = 'not_in_catalog') AS not_in_catalog,
  count(*) FILTER (WHERE verdict = 'unmatched') AS unmatched,
  count(*) FILTER (WHERE verdict = 'unfinished') AS unfinished,
  count(*) FILTER (WHERE verdict = 'unknown') AS unknown,
  round(100.0 * count(*) FILTER (WHERE verdict = 'matched')
    / NULLIF(count(*) FILTER (WHERE verdict NOT IN ('unfinished', 'unknown')), 0)) AS matched_pct_of_verdicts,
  count(*) FILTER (WHERE outcome = 'added') AS added
FROM scans
GROUP BY day
ORDER BY day DESC;

-- (b) Per brand. `not_in_catalog_name_read` is the ingest-next list: the brand is known and a shade
-- name was read, but the catalog has nothing like it. The rest of `not_in_catalog` had no readable
-- name. `brand_not_resolved` = brand text that is no catalog brand: a brand to add, or a misread.
WITH ended AS (
  SELECT
    COALESCE(cs.metadata->'resolver'->'previous', cs.metadata->'resolver') AS resolver,
    cs.metadata->'bottle'->'lastNextFrame' AS pending
  FROM capture_session cs
  WHERE cs.outcome IS NOT NULL
    AND cs.ended_at >= now() - interval '28 days'
    AND cs.metadata->>'source' IS DISTINCT FROM 'bottle-eval'
    -- jsonb comparison, no cast: a client can start a session with any metadata.
    AND COALESCE(
      cs.metadata->'resolver'->'previous'->'audit'->'frameCount',
      cs.metadata->'resolver'->'audit'->'frameCount',
      cs.metadata->'pipeline'->'ingest'->'framesReceived'
    ) > '0'::jsonb
),
scans AS (
  SELECT
    resolver->'brand'->>'brandId' IS NOT NULL AS in_catalog,
    CASE
      WHEN resolver->'brand'->>'brandId' IS NOT NULL THEN resolver->'brand'->>'name'
      WHEN resolver->'brand'->>'name' IS NOT NULL THEN '(typed, not in catalog)'
      WHEN resolver->'audit'->'evidence'->'brandRead'->>'source' = 'pipeline'
        THEN left(regexp_replace(btrim(resolver->'audit'->'evidence'->'brandRead'->>'text'), '\s+', ' ', 'g'), 80)
    END AS brand,
    resolver->>'step' = 'create_card'
      AND (pending->>'surface' <> 'box' AND pending->>'reason' <> 'tie_break' AND resolver->>'finalizedAt' IS NULL) IS NOT TRUE
      AS not_in_catalog,
    COALESCE(
      resolver->'audit'->'evidence'->>'shadeName',
      resolver->'audit'->'evidence'->>'shadeNameListed',
      resolver->'audit'->'evidence'->>'shadeNamePick'
    ) IS NOT NULL AS name_read
  FROM ended
  WHERE resolver->>'version' LIKE 'bottle-%'
    AND resolver->>'step' NOT LIKE 'matched\_%'
)
SELECT
  min(brand) AS brand,
  in_catalog,
  count(*) FILTER (WHERE not_in_catalog) AS not_in_catalog,
  count(*) FILTER (WHERE not_in_catalog AND in_catalog AND name_read) AS not_in_catalog_name_read,
  count(*) FILTER (WHERE NOT in_catalog) AS brand_not_resolved
FROM scans
WHERE brand IS NOT NULL
  AND (not_in_catalog OR NOT in_catalog)
GROUP BY lower(brand), in_catalog
ORDER BY count(*) DESC, 1;

COMMIT;
